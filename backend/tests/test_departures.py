"""Tests for departures list/detail, readiness evaluation, operations, checklists, and check-in."""

import uuid
from datetime import timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import (
    AdminRoleSlug,
    AuditLog,
    Batch,
    Booking,
    BookingSource,
    BookingStatus,
    SiteSettings,
    StaffCapability,
    Traveler,
)
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


async def _seed_confirmed_booking(
    db: AsyncSession,
    batch: Batch,
    *,
    seat_count: int = 2,
    balance_due_inr: int = 0,
    pickup_point: str | None = "Kozhikode",
    package_pickup_location: str | None = None,
    forest_permit_taken: bool = False,
    travelers: list[dict] | None = None,
    lead_name: str = "Asha Menon",
    lead_phone: str = "+919845012345",
    status: str = BookingStatus.CONFIRMED.value,
) -> Booking:
    booking = Booking(
        public_reference=f"RE-{uuid.uuid4().hex[:8].upper()}",
        batch_id=batch.id,
        status=status,
        seat_count=seat_count,
        unit_price_inr=3000,
        subtotal_inr=3000 * seat_count,
        total_amount_inr=3000 * seat_count,
        upfront_amount_inr=3000 * seat_count - balance_due_inr,
        balance_due_inr=balance_due_inr,
        lead_name=lead_name,
        lead_email="asha@example.com",
        lead_phone=lead_phone,
        pickup_point=pickup_point,
        package_pickup_location=package_pickup_location,
        booking_source=BookingSource.WHATSAPP.value,
        forest_permit_taken=forest_permit_taken,
        pass_access_token=uuid.uuid4().hex,
    )
    db.add(booking)
    await db.flush()
    for t in travelers or []:
        db.add(Traveler(booking_id=booking.id, **t))
    batch.booked_seats += seat_count
    await db.commit()
    await db.refresh(booking)
    return booking


@pytest.mark.asyncio
async def test_departures_rbac_scoping_and_finance_visibility(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch_a = await _seed_trip_and_batch(db_session, total_seats=10)
    leader_a, leader_a_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    leader_b, leader_b_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    ops, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, content_headers = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)
    _, finance_headers = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)

    batch_a.coordinator_admin_id = leader_a.id
    batch_b = Batch(
        trip_id=trip.id,
        batch_code="OTHER-202",
        start_date=today_ist() + timedelta(days=5),
        end_date=today_ist() + timedelta(days=7),
        price_inr=3000,
        total_seats=10,
        status="OPEN",
        coordinator_admin_id=leader_b.id,
    )
    past_batch = Batch(
        trip_id=trip.id,
        batch_code="PAST-001",
        start_date=today_ist() - timedelta(days=10),
        end_date=today_ist() - timedelta(days=8),
        price_inr=3000,
        total_seats=10,
        status="COMPLETED",
        coordinator_admin_id=leader_a.id,
    )
    cancelled_batch = Batch(
        trip_id=trip.id,
        batch_code="CANC-001",
        start_date=today_ist() + timedelta(days=4),
        end_date=today_ist() + timedelta(days=6),
        price_inr=3000,
        total_seats=10,
        status="CANCELLED",
        coordinator_admin_id=leader_a.id,
    )
    db_session.add_all([batch_b, past_batch, cancelled_batch])
    await db_session.commit()

    # Content manager 403 on all departure routes.
    assert (await client.get("/api/admin/departures", headers=content_headers)).status_code == 403
    assert (
        await client.get(f"/api/admin/departures/{batch_a.id}", headers=content_headers)
    ).status_code == 403
    assert (
        await client.put(
            f"/api/admin/departures/{batch_a.id}/operations",
            headers=content_headers,
            json={},
        )
    ).status_code == 403
    assert (
        await client.put(
            f"/api/admin/departures/{batch_a.id}/checklist/first_aid_packed",
            headers=content_headers,
            json={"done": True},
        )
    ).status_code == 403

    # Upcoming excludes past and cancelled.
    ops_upcoming = (await client.get("/api/admin/departures", headers=ops_headers)).json()
    assert {row["batchId"] for row in ops_upcoming} == {str(batch_a.id), str(batch_b.id)}

    ops_past = (await client.get("/api/admin/departures?view=past", headers=ops_headers)).json()
    assert [row["batchId"] for row in ops_past] == [str(past_batch.id)]

    # Trek leader only sees own departure.
    leader_list = (await client.get("/api/admin/departures", headers=leader_a_headers)).json()
    assert [row["batchId"] for row in leader_list] == [str(batch_a.id)]
    assert (
        await client.get(f"/api/admin/departures/{batch_b.id}", headers=leader_a_headers)
    ).status_code == 404
    assert (
        await client.put(
            f"/api/admin/departures/{batch_b.id}/checklist/first_aid_packed",
            headers=leader_a_headers,
            json={"done": True},
        )
    ).status_code == 404

    # Even if trek leader is granted can_manage_batches, they remain scoped.
    leader_a.permission_overrides = {StaffCapability.MANAGE_BATCHES.value: True}
    await db_session.commit()
    assert (
        await client.put(
            f"/api/admin/departures/{batch_b.id}/operations",
            headers=leader_a_headers,
            json={"vehicleType": "Tempo"},
        )
    ).status_code == 404

    # Finance manager cannot write operations or checklist.
    assert (
        await client.put(
            f"/api/admin/departures/{batch_a.id}/operations",
            headers=finance_headers,
            json={"vehicleType": "Tempo"},
        )
    ).status_code == 403
    assert (
        await client.put(
            f"/api/admin/departures/{batch_a.id}/checklist/first_aid_packed",
            headers=finance_headers,
            json={"done": True},
        )
    ).status_code == 403

    # Finance field: null for leader, present for ops and finance.
    leader_detail = (
        await client.get(f"/api/admin/departures/{batch_a.id}", headers=leader_a_headers)
    ).json()
    assert leader_detail["finance"] is None
    assert (
        await client.get(f"/api/admin/departures/{batch_a.id}", headers=ops_headers)
    ).json()["finance"] is not None
    assert (
        await client.get(f"/api/admin/departures/{batch_a.id}", headers=finance_headers)
    ).json()["finance"] is not None

    # Revoking can_manage_expenses on ops hides finance.
    ops.permission_overrides = {StaffCapability.MANAGE_EXPENSES.value: False}
    await db_session.commit()
    assert (
        await client.get(f"/api/admin/departures/{batch_a.id}", headers=ops_headers)
    ).json()["finance"] is None


@pytest.mark.asyncio
async def test_readiness_blocking_removed_key_tick_idempotency_and_privacy(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    trip.requires_permit = True
    leader, _ = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    batch.coordinator_admin_id = leader.id
    db_session.add(
        SiteSettings(
            site_title="Raw Escape",
            operations_config={
                "checklist": [
                    {"key": "old_item", "label": "Old item", "mandatory": True},
                    {"key": "kit_ready", "label": "Kit ready", "mandatory": True},
                ]
            },
        )
    )
    await db_session.commit()

    await _seed_confirmed_booking(
        db_session,
        batch,
        seat_count=1,
        balance_due_inr=500,
        pickup_point=None,
        forest_permit_taken=True,
        travelers=[
            {
                "full_name": "Kavya Nair",
                "id_proof_type": "AADHAAR",
                "id_proof_number": "SECRET-ID-1234",
                "emergency_contact_name": "Ravi Nair",
                "emergency_contact_phone": "+919800000002",
                "medical_notes": "Asthma inhaler",
                "forest_permit_taken": True,
            }
        ],
    )
    await _seed_confirmed_booking(
        db_session,
        batch,
        seat_count=1,
        balance_due_inr=0,
        pickup_point="Ernakulam",
        package_pickup_location="Kochi Airport",
        forest_permit_taken=True,
        travelers=[
            {
                "full_name": "Dev Raj",
                "id_proof_type": "PASSPORT",
                "id_proof_number": "P9999999",
                "emergency_contact_name": "Meera Raj",
                "emergency_contact_phone": "+919800000003",
                "forest_permit_taken": True,
            }
        ],
    )

    # Tick old_item and kit_ready.
    first_tick = await client.put(
        f"/api/admin/departures/{batch.id}/checklist/kit_ready",
        headers=ops_headers,
        json={"done": True},
    )
    assert first_tick.status_code == 200
    kit_check_1 = next(c for c in first_tick.json()["checks"] if c["key"] == "kit_ready")
    assert kit_check_1["done"] is True
    first_done_at = kit_check_1["doneAt"]

    # Ticking again is idempotent and keeps the first doneAt.
    second_tick = await client.put(
        f"/api/admin/departures/{batch.id}/checklist/kit_ready",
        headers=ops_headers,
        json={"done": True},
    )
    assert second_tick.status_code == 200
    kit_check_2 = next(c for c in second_tick.json()["checks"] if c["key"] == "kit_ready")
    assert kit_check_2["doneAt"] == first_done_at

    assert (
        await client.put(
            f"/api/admin/departures/{batch.id}/checklist/old_item",
            headers=ops_headers,
            json={"done": True},
        )
    ).status_code == 200

    # Remove old_item from config and add one mandatory item that remains undone.
    settings = await db_session.scalar(select(SiteSettings).limit(1))
    assert settings is not None
    settings.operations_config = {
        "checklist": [
            {"key": "kit_ready", "label": "Kit ready", "mandatory": True},
            {"key": "vehicle_confirmed", "label": "Vehicle confirmed", "mandatory": True},
        ]
    }
    await db_session.commit()

    detail = (await client.get(f"/api/admin/departures/{batch.id}", headers=ops_headers)).json()
    keys = {c["key"] for c in detail["checks"]}
    assert "old_item" not in keys
    # High percent (5 of 7 = 71%) yet still blocked because vehicle_confirmed is mandatory.
    assert detail["blocked"] is True
    assert detail["readinessPercent"] >= 70
    assert detail["openChecks"] == ["Vehicle confirmed"]

    # Unknown checklist key returns 404.
    assert (
        await client.put(
            f"/api/admin/departures/{batch.id}/checklist/old_item",
            headers=ops_headers,
            json={"done": False},
        )
    ).status_code == 404

    # Pickup groups sorted alphabetically with "Pickup not set" last.
    assert [g["pickupPoint"] for g in detail["pickupGroups"]] == [
        "Kochi Airport",
        "Pickup not set",
    ]

    # Sensitive fields are never exposed on departure detail.
    for group in detail["pickupGroups"]:
        for b in group["bookings"]:
            assert "leadEmail" not in b
            for t in b["travelers"]:
                assert "idProofNumber" not in t
                assert "idProofType" not in t
                assert "medicalNotes" not in t

    # Operations PUT full replace turns blank strings into null and audits field names only.
    ops_put = await client.put(
        f"/api/admin/departures/{batch.id}/operations",
        headers=ops_headers,
        json={
            "vehicleType": "Tempo Traveller",
            "vehicleRegistration": "KL-11-AB-1234",
            "driverName": "Suresh Private",
            "driverPhone": "+919999888877",
            "stayName": "   ",
            "reportingNote": "Report by 6 AM",
            "minSeats": 5,
        },
    )
    assert ops_put.status_code == 200
    ops_data = ops_put.json()["operations"]
    assert ops_data["stayName"] is None
    assert ops_data["minSeats"] == 5
    assert ops_data["effectiveMinSeats"] == 5

    audit = await db_session.scalar(
        select(AuditLog)
        .where(AuditLog.action == "departure.operations_updated")
        .order_by(AuditLog.created_at.desc())
    )
    assert audit is not None
    assert "Suresh Private" not in str(audit.details)
    assert "9999888877" not in str(audit.details)
    assert set(audit.details.keys()) == {"fields"}
    assert "driver_phone" in audit.details["fields"]


@pytest.mark.asyncio
async def test_per_traveller_checkin_rules(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    # 2 seats, 2 named travellers.
    booking = await _seed_confirmed_booking(
        db_session,
        batch,
        seat_count=2,
        travelers=[{"full_name": "One"}, {"full_name": "Two"}],
    )
    t1_id, t2_id = (
        await db_session.execute(
            select(Traveler.id)
            .where(Traveler.booking_id == booking.id)
            .order_by(Traveler.full_name)
        )
    ).scalars().all()

    # Check in first traveller -> booking remains unchecked.
    r1 = await client.patch(
        f"/api/admin/bookings/{booking.id}/check-in",
        headers=ops_headers,
        json={"checkedIn": True, "travelerId": str(t1_id)},
    )
    assert r1.status_code == 200
    assert r1.json()["checkedInAt"] is None
    t_map = {t["id"]: t["checkedInAt"] for t in r1.json()["travelers"]}
    assert t_map[str(t1_id)] is not None
    assert t_map[str(t2_id)] is None

    # Check in second traveller -> booking becomes checked in.
    r2 = await client.patch(
        f"/api/admin/bookings/{booking.id}/check-in",
        headers=ops_headers,
        json={"checkedIn": True, "travelerId": str(t2_id)},
    )
    assert r2.status_code == 200
    first_booking_ts = r2.json()["checkedInAt"]
    assert first_booking_ts is not None

    # Re-checking whole booking keeps existing timestamps.
    r3 = await client.patch(
        f"/api/admin/bookings/{booking.id}/check-in",
        headers=ops_headers,
        json={"checkedIn": True},
    )
    assert r3.status_code == 200
    assert r3.json()["checkedInAt"] == first_booking_ts

    # Unchecking whole booking clears booking and all travellers.
    r4 = await client.patch(
        f"/api/admin/bookings/{booking.id}/check-in",
        headers=ops_headers,
        json={"checkedIn": False},
    )
    assert r4.status_code == 200
    assert r4.json()["checkedInAt"] is None
    assert all(t["checkedInAt"] is None for t in r4.json()["travelers"])

    # Whole-booking check-in stamps every traveller.
    r5 = await client.patch(
        f"/api/admin/bookings/{booking.id}/check-in",
        headers=ops_headers,
        json={"checkedIn": True},
    )
    assert r5.status_code == 200
    assert all(t["checkedInAt"] is not None for t in r5.json()["travelers"])

    # Traveller from another booking returns 404.
    assert (
        await client.patch(
            f"/api/admin/bookings/{booking.id}/check-in",
            headers=ops_headers,
            json={"checkedIn": True, "travelerId": str(uuid.uuid4())},
        )
    ).status_code == 404

    # Booking with seat_count > named travellers stays unchecked on per-traveller check-in.
    under_named = await _seed_confirmed_booking(
        db_session,
        batch,
        seat_count=3,
        travelers=[{"full_name": "Solo Named"}],
    )
    only_t = await db_session.scalar(
        select(Traveler.id).where(Traveler.booking_id == under_named.id)
    )
    r6 = await client.patch(
        f"/api/admin/bookings/{under_named.id}/check-in",
        headers=ops_headers,
        json={"checkedIn": True, "travelerId": str(only_t)},
    )
    assert r6.status_code == 200
    assert r6.json()["checkedInAt"] is None
    assert r6.json()["travelers"][0]["checkedInAt"] is not None


@pytest.mark.asyncio
async def test_partially_refunded_active_and_refund_pending_listed_only(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    trip.requires_permit = True
    leader, _ = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    batch.coordinator_admin_id = leader.id
    await db_session.commit()

    # Partially refunded booking: 2 seats, balance due 500, missing permit & details.
    part_ref = await _seed_confirmed_booking(
        db_session,
        batch,
        seat_count=2,
        balance_due_inr=500,
        pickup_point="Kozhikode",
        forest_permit_taken=False,
        lead_name="Meera Partial",
        status=BookingStatus.PARTIALLY_REFUNDED.value,
        travelers=[{"full_name": "Meera One"}, {"full_name": "Meera Two"}],
    )
    # Refund pending booking: 3 seats, balance due 1200, missing permit & details.
    ref_pending = await _seed_confirmed_booking(
        db_session,
        batch,
        seat_count=3,
        balance_due_inr=1200,
        pickup_point="Kozhikode",
        forest_permit_taken=False,
        lead_name="Ravi Pending",
        status=BookingStatus.REFUND_PENDING.value,
        travelers=[{"full_name": "Ravi One"}],
    )

    detail = (await client.get(f"/api/admin/departures/{batch.id}", headers=ops_headers)).json()

    # Both bookings appear in pickupGroups with their statuses.
    all_rows = [b for g in detail["pickupGroups"] for b in g["bookings"]]
    by_id = {b["id"]: b for b in all_rows}
    assert by_id[str(part_ref.id)]["status"] == BookingStatus.PARTIALLY_REFUNDED.value
    assert by_id[str(ref_pending.id)]["status"] == BookingStatus.REFUND_PENDING.value

    # Only PARTIALLY_REFUNDED is counted in activeSeats, balanceDueInr, and readiness checks.
    assert detail["bookedSeats"] == 5
    assert detail["activeSeats"] == 2
    assert detail["balanceDueInr"] == 500
    checks = {c["key"]: c for c in detail["checks"]}
    assert checks["balances_cleared"]["detail"] == "₹500 due from 1 booking(s)"
    assert checks["traveller_details"]["detail"] == "2 of 2 missing"
    assert checks["emergency_contacts"]["detail"] == "2 of 2 traveller(s) missing"
    assert checks["permits_taken"]["detail"] == "1 of 1 booking(s) pending"

    # Partially refunded booking can be checked in and counts toward checkedInCount.
    ok_checkin = await client.patch(
        f"/api/admin/bookings/{part_ref.id}/check-in",
        headers=ops_headers,
        json={"checkedIn": True},
    )
    assert ok_checkin.status_code == 200
    assert ok_checkin.json()["checkedInAt"] is not None

    after_checkin = (
        await client.get(f"/api/admin/departures/{batch.id}", headers=ops_headers)
    ).json()
    assert after_checkin["checkedInCount"] == 2

    # Refund pending booking cannot be checked in.
    blocked_checkin = await client.patch(
        f"/api/admin/bookings/{ref_pending.id}/check-in",
        headers=ops_headers,
        json={"checkedIn": True},
    )
    assert blocked_checkin.status_code == 409

