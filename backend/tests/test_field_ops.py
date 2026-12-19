"""Tests for field operations: vehicles, rooms, assignments, incidents, scan, occurredAt."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import (
    AdminNotification,
    AdminRoleSlug,
    AuditLog,
    Batch,
    BookingStatus,
    Traveler,
)
from tests.test_departures import _seed_confirmed_booking
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


@pytest.mark.asyncio
async def test_vehicles_rooms_rbac_capacity_and_cross_batch(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch_a = await _seed_trip_and_batch(db_session, total_seats=10)
    batch_b = Batch(
        trip_id=trip.id,
        batch_code="OTHER-99",
        start_date=today_ist() + timedelta(days=6),
        end_date=today_ist() + timedelta(days=8),
        price_inr=3000,
        total_seats=10,
        status="OPEN",
    )
    db_session.add(batch_b)
    await db_session.commit()

    leader_a, leader_a_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, finance_headers = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, content_headers = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)

    batch_a.coordinator_admin_id = leader_a.id
    await db_session.commit()

    booking_a = await _seed_confirmed_booking(
        db_session,
        batch_a,
        seat_count=2,
        travelers=[
            {"full_name": "Trav One"},
            {"full_name": "Trav Two"},
        ],
    )
    booking_b = await _seed_confirmed_booking(
        db_session,
        batch_b,
        seat_count=1,
        travelers=[{"full_name": "Trav Other"}],
    )
    t1, t2 = list(
        (
            await db_session.execute(
                select(Traveler)
                .where(Traveler.booking_id == booking_a.id)
                .order_by(Traveler.full_name.asc())
            )
        ).scalars()
    )
    t_other = (
        await db_session.execute(select(Traveler).where(Traveler.booking_id == booking_b.id))
    ).scalar_one()

    # Finance and content get 403.
    for hdrs in (finance_headers, content_headers):
        assert (
            await client.get(f"/api/admin/departures/{batch_a.id}/vehicles", headers=hdrs)
        ).status_code == 403
        assert (
            await client.post(
                f"/api/admin/departures/{batch_a.id}/vehicles",
                headers=hdrs,
                json={"label": "Tempo 1", "capacity": 12},
            )
        ).status_code == 403
        assert (
            await client.post(
                f"/api/admin/departures/{batch_a.id}/rooms",
                headers=hdrs,
                json={"label": "Room 101", "capacity": 2},
            )
        ).status_code == 403

    # Trek leader cannot create vehicles/rooms (403).
    assert (
        await client.post(
            f"/api/admin/departures/{batch_a.id}/vehicles",
            headers=leader_a_headers,
            json={"label": "Tempo 1", "capacity": 1},
        )
    ).status_code == 403

    # Ops creates vehicle (capacity 1) and room (capacity 1) on batch_a and vehicle on batch_b.
    v_res = await client.post(
        f"/api/admin/departures/{batch_a.id}/vehicles",
        headers=ops_headers,
        json={"label": "Tempo 1", "registration": "KL-11-AA-1234", "capacity": 1},
    )
    assert v_res.status_code == 201
    vehicle_a = v_res.json()

    vb_res = await client.post(
        f"/api/admin/departures/{batch_b.id}/vehicles",
        headers=ops_headers,
        json={"label": "Tempo B", "capacity": 5},
    )
    assert vb_res.status_code == 201
    vehicle_b = vb_res.json()

    r_res = await client.post(
        f"/api/admin/departures/{batch_a.id}/rooms",
        headers=ops_headers,
        json={"label": "Dorm A", "capacity": 1},
    )
    assert r_res.status_code == 201
    room_a = r_res.json()

    # Over capacity -> 409 for vehicle and room.
    over_v = await client.put(
        f"/api/admin/departures/{batch_a.id}/assignments",
        headers=leader_a_headers,
        json={
            "assignments": [
                {"travelerId": str(t1.id), "vehicleId": vehicle_a["id"]},
                {"travelerId": str(t2.id), "vehicleId": vehicle_a["id"]},
            ]
        },
    )
    assert over_v.status_code == 409

    over_r = await client.put(
        f"/api/admin/departures/{batch_a.id}/assignments",
        headers=leader_a_headers,
        json={
            "assignments": [
                {"travelerId": str(t1.id), "roomId": room_a["id"]},
                {"travelerId": str(t2.id), "roomId": room_a["id"]},
            ]
        },
    )
    assert over_r.status_code == 409

    # Cross-batch traveler or vehicle -> 422.
    cross_t = await client.put(
        f"/api/admin/departures/{batch_a.id}/assignments",
        headers=ops_headers,
        json={"assignments": [{"travelerId": str(t_other.id), "vehicleId": vehicle_a["id"]}]},
    )
    assert cross_t.status_code == 422

    cross_v = await client.put(
        f"/api/admin/departures/{batch_a.id}/assignments",
        headers=ops_headers,
        json={"assignments": [{"travelerId": str(t1.id), "vehicleId": vehicle_b["id"]}]},
    )
    assert cross_v.status_code == 422

    # Valid assignment by assigned trek leader.
    ok = await client.put(
        f"/api/admin/departures/{batch_a.id}/assignments",
        headers=leader_a_headers,
        json={
            "assignments": [
                {"travelerId": str(t1.id), "vehicleId": vehicle_a["id"], "roomId": room_a["id"]}
            ]
        },
    )
    assert ok.status_code == 200

    # Departure detail includes vehicles, rooms, assignments, openIncidentCount.
    detail = await client.get(f"/api/admin/departures/{batch_a.id}", headers=leader_a_headers)
    assert detail.status_code == 200
    body = detail.json()
    assert len(body["vehicles"]) == 1
    assert body["vehicles"][0]["assignedCount"] == 1
    assert len(body["rooms"]) == 1
    assert body["rooms"][0]["assignedCount"] == 1
    assert body["openIncidentCount"] == 0
    assert any(
        a["travelerId"] == str(t1.id) and a["vehicleId"] == vehicle_a["id"]
        for a in body["assignments"]
    )

    # Trek leader cannot access other batch.
    assert (
        await client.get(f"/api/admin/departures/{batch_b.id}/vehicles", headers=leader_a_headers)
    ).status_code == 404


@pytest.mark.asyncio
async def test_incidents_privacy_notifications_and_attention(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, batch_a = await _seed_trip_and_batch(db_session, total_seats=10)
    leader_a, leader_a_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    leader_b, leader_b_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    ops, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    super_admin, _ = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, finance_headers = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, content_headers = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)

    batch_a.coordinator_admin_id = leader_a.id
    await db_session.commit()

    # Finance/content blocked.
    assert (
        await client.get(f"/api/admin/departures/{batch_a.id}/incidents", headers=finance_headers)
    ).status_code == 403
    assert (
        await client.post(
            f"/api/admin/departures/{batch_a.id}/incidents",
            headers=content_headers,
            json={
                "severity": "LOW",
                "category": "OTHER",
                "occurredAt": datetime.now(UTC).isoformat(),
                "summary": "Minor note",
                "details": "Nothing serious",
            },
        )
    ).status_code == 403

    # Leader B cannot see batch A incidents.
    assert (
        await client.get(f"/api/admin/departures/{batch_a.id}/incidents", headers=leader_b_headers)
    ).status_code == 404

    secret_details = "CONFIDENTIAL_MEDICAL_FALL_DETAILS_987"
    secret_summary = "PRIVATE_ANKLE_SPRAIN_SUMMARY"

    # LOW incident does NOT notify.
    low_res = await client.post(
        f"/api/admin/departures/{batch_a.id}/incidents",
        headers=leader_a_headers,
        json={
            "severity": "LOW",
            "category": "LOST_PROPERTY",
            "occurredAt": datetime.now(UTC).isoformat(),
            "summary": "Lost cap",
            "details": "Found near camp",
        },
    )
    assert low_res.status_code == 201
    low_notifs = list(
        (
            await db_session.execute(
                select(AdminNotification).where(AdminNotification.kind == "incident.reported")
            )
        ).scalars()
    )
    assert low_notifs == []

    # Attention item is medium when only LOW/MEDIUM incidents are open.
    attn_low = await client.get("/api/admin/attention", headers=ops_headers)
    assert attn_low.status_code == 200
    inc_items = [i for i in attn_low.json() if i["key"] == "incident_open"]
    assert len(inc_items) == 1
    assert inc_items[0]["severity"] == "medium"

    # HIGH incident notifies ops and super admin, title has batch code and severity ONLY.
    high_res = await client.post(
        f"/api/admin/departures/{batch_a.id}/incidents",
        headers=leader_a_headers,
        json={
            "severity": "HIGH",
            "category": "INJURY",
            "occurredAt": datetime.now(UTC).isoformat(),
            "summary": secret_summary,
            "details": secret_details,
        },
    )
    assert high_res.status_code == 201
    high_id = high_res.json()["id"]

    notifs = list(
        (
            await db_session.execute(
                select(AdminNotification).where(AdminNotification.kind == "incident.reported")
            )
        ).scalars()
    )
    recipient_ids = {n.admin_user_id for n in notifs}
    assert ops.id in recipient_ids
    assert super_admin.id in recipient_ids
    for note in notifs:
        assert batch_a.batch_code in note.title
        assert "HIGH" in note.title
        assert secret_details not in note.title
        assert secret_summary not in note.title

    # AuditLog must NEVER contain summary or details.
    audits = list(
        (
            await db_session.execute(
                select(AuditLog).where(AuditLog.resource_type == "incident_report")
            )
        ).scalars()
    )
    assert len(audits) == 2
    for audit in audits:
        serialized = str(audit.details)
        assert secret_details not in serialized
        assert secret_summary not in serialized
        assert "Lost cap" not in serialized

    # Attention becomes critical when HIGH is open.
    attn_high = await client.get("/api/admin/attention", headers=ops_headers)
    inc_high = [i for i in attn_high.json() if i["key"] == "incident_open"]
    assert len(inc_high) == 1
    assert inc_high[0]["severity"] == "critical"
    assert inc_high[0]["count"] == 2
    assert secret_summary not in inc_high[0]["title"]

    # Leader cannot resolve (403); ops can resolve.
    assert (
        await client.post(
            f"/api/admin/departures/{batch_a.id}/incidents/{high_id}/resolve",
            headers=leader_a_headers,
            json={"actionTaken": "Evacuated safely"},
        )
    ).status_code == 403

    resolved = await client.post(
        f"/api/admin/departures/{batch_a.id}/incidents/{high_id}/resolve",
        headers=ops_headers,
        json={"actionTaken": "Evacuated safely"},
    )
    assert resolved.status_code == 200
    assert resolved.json()["status"] == "RESOLVED"
    assert resolved.json()["actionTaken"] == "Evacuated safely"


@pytest.mark.asyncio
async def test_scan_checkin_and_occurred_at(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch_a = await _seed_trip_and_batch(db_session, total_seats=10)
    batch_b = Batch(
        trip_id=trip.id,
        batch_code="SCAN-B",
        start_date=today_ist() + timedelta(days=6),
        end_date=today_ist() + timedelta(days=8),
        price_inr=3000,
        total_seats=10,
        status="OPEN",
    )
    db_session.add(batch_b)
    await db_session.commit()

    leader_a, leader_a_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    batch_a.coordinator_admin_id = leader_a.id
    await db_session.commit()

    booking_a = await _seed_confirmed_booking(
        db_session, batch_a, seat_count=1, travelers=[{"full_name": "Scan One"}]
    )
    booking_b = await _seed_confirmed_booking(
        db_session, batch_b, seat_count=1, travelers=[{"full_name": "Other Batch"}]
    )
    cancelled_a = await _seed_confirmed_booking(
        db_session,
        batch_a,
        seat_count=1,
        status=BookingStatus.CANCELLED.value,
        travelers=[{"full_name": "Cancelled"}],
    )

    # Bare code works, lower-cased.
    res_bare = await client.post(
        f"/api/admin/departures/{batch_a.id}/checkin-scan",
        headers=leader_a_headers,
        json={"code": booking_a.public_reference.lower()},
    )
    assert res_bare.status_code == 200
    assert res_bare.json()["id"] == str(booking_a.id)
    assert res_bare.json()["checkedInAt"] is None  # scan does not check in

    # Booking pass URL works.
    res_url = await client.post(
        f"/api/admin/departures/{batch_a.id}/checkin-scan",
        headers=leader_a_headers,
        json={"code": f"https://rawescape.in/booking/{booking_a.public_reference}?token=abc"},
    )
    assert res_url.status_code == 200
    assert res_url.json()["id"] == str(booking_a.id)

    # Unknown, other-batch, and cancelled return identical 404 detail.
    r_unknown = await client.post(
        f"/api/admin/departures/{batch_a.id}/checkin-scan",
        headers=leader_a_headers,
        json={"code": "RE-DOESNOTEXIST"},
    )
    r_other = await client.post(
        f"/api/admin/departures/{batch_a.id}/checkin-scan",
        headers=leader_a_headers,
        json={"code": booking_b.public_reference},
    )
    r_cancelled = await client.post(
        f"/api/admin/departures/{batch_a.id}/checkin-scan",
        headers=leader_a_headers,
        json={"code": cancelled_a.public_reference},
    )
    assert r_unknown.status_code == r_other.status_code == r_cancelled.status_code == 404
    assert r_unknown.json()["error"]["message"] == r_other.json()["error"]["message"]
    assert r_unknown.json()["error"]["message"] == r_cancelled.json()["error"]["message"]

    # occurredAt validation: future -> 422, > 72h old -> 422.
    future_ts = (datetime.now(UTC) + timedelta(minutes=10)).isoformat()
    old_ts = (datetime.now(UTC) - timedelta(hours=73)).isoformat()
    assert (
        await client.patch(
            f"/api/admin/bookings/{booking_a.id}/check-in",
            headers=leader_a_headers,
            json={"checkedIn": True, "occurredAt": future_ts},
        )
    ).status_code == 422
    assert (
        await client.patch(
            f"/api/admin/bookings/{booking_a.id}/check-in",
            headers=leader_a_headers,
            json={"checkedIn": True, "occurredAt": old_ts},
        )
    ).status_code == 422

    # First check-in time wins on retry.
    first_ts = (datetime.now(UTC) - timedelta(hours=2)).replace(microsecond=0)
    second_ts = (datetime.now(UTC) - timedelta(hours=1)).replace(microsecond=0)
    c1 = await client.patch(
        f"/api/admin/bookings/{booking_a.id}/check-in",
        headers=leader_a_headers,
        json={"checkedIn": True, "occurredAt": first_ts.isoformat()},
    )
    assert c1.status_code == 200
    saved_first = c1.json()["checkedInAt"]
    parsed_first = datetime.fromisoformat(saved_first.replace("Z", "+00:00"))
    if parsed_first.tzinfo is None:
        parsed_first = parsed_first.replace(tzinfo=UTC)
    assert parsed_first == first_ts

    c2 = await client.patch(
        f"/api/admin/bookings/{booking_a.id}/check-in",
        headers=leader_a_headers,
        json={"checkedIn": True, "occurredAt": second_ts.isoformat()},
    )
    assert c2.status_code == 200
    assert c2.json()["checkedInAt"] == saved_first


@pytest.mark.asyncio
async def test_cancelled_travellers_free_their_seat_and_transfer_clears_assignments(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    target = Batch(
        trip_id=trip.id,
        batch_code="FIELD-T",
        start_date=today_ist() + timedelta(days=20),
        end_date=today_ist() + timedelta(days=22),
        price_inr=3000,
        total_seats=10,
        status="OPEN",
    )
    db_session.add(target)
    await db_session.commit()
    _, headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    first = await _seed_confirmed_booking(
        db_session, batch, seat_count=1, travelers=[{"full_name": "First"}]
    )
    second = await _seed_confirmed_booking(
        db_session, batch, seat_count=1, travelers=[{"full_name": "Second"}]
    )
    first_id, second_id, batch_id, target_id = first.id, second.id, batch.id, target.id

    async def traveller(booking_id: uuid.UUID) -> Traveler:
        return (
            await db_session.execute(
                select(Traveler)
                .where(Traveler.booking_id == booking_id)
                .execution_options(populate_existing=True)
            )
        ).scalar_one()

    t1, t2 = (await traveller(first_id)).id, (await traveller(second_id)).id
    base = f"/api/admin/departures/{batch_id}"
    vehicle = (
        await client.post(
            f"{base}/vehicles", headers=headers, json={"label": "Jeep", "capacity": 1}
        )
    ).json()
    room = (
        await client.post(f"{base}/rooms", headers=headers, json={"label": "R1", "capacity": 1})
    ).json()

    async def assign(traveler_id: uuid.UUID) -> int:
        res = await client.put(
            f"{base}/assignments",
            headers=headers,
            json={
                "assignments": [
                    {
                        "travelerId": str(traveler_id),
                        "vehicleId": vehicle["id"],
                        "roomId": room["id"],
                    }
                ]
            },
        )
        return res.status_code

    assert await assign(t1) == 200
    assert await assign(t2) == 409

    # Once the first booking is cancelled its seat and bed are free again.
    first.status = BookingStatus.CANCELLED.value
    await db_session.commit()
    assert await assign(t1) == 422
    assert await assign(t2) == 200
    detail = (await client.get(base, headers=headers)).json()
    assert detail["vehicles"][0]["assignedCount"] == 1
    assert (await client.get(f"{base}/rooms", headers=headers)).json()[0]["assignedCount"] == 1

    # Moving to another departure must not carry the old vehicle or room along.
    moved = await client.post(
        f"/api/admin/bookings/{second_id}/transfer",
        headers=headers,
        json={"targetBatchId": str(target_id), "reason": "Customer asked to move"},
    )
    assert moved.status_code == 200, moved.text
    after = await traveller(second_id)
    assert after.vehicle_id is None
    assert after.room_id is None


@pytest.mark.asyncio
async def test_field_ops_rejects_null_required_fields_bad_links_and_future_incidents(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    _, headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    base = f"/api/admin/departures/{batch.id}"
    vehicle = (
        await client.post(f"{base}/vehicles", headers=headers, json={"label": "Jeep"})
    ).json()
    room = (
        await client.post(f"{base}/rooms", headers=headers, json={"label": "R1", "capacity": 2})
    ).json()
    for url, field in (
        (f"{base}/vehicles/{vehicle['id']}", "label"),
        (f"{base}/vehicles/{vehicle['id']}", "sortOrder"),
        (f"{base}/rooms/{room['id']}", "label"),
        (f"{base}/rooms/{room['id']}", "capacity"),
    ):
        res = await client.patch(url, headers=headers, json={field: None})
        assert res.status_code == 422, (url, field)

    bad_link = await client.post(
        f"{base}/checkin-scan", headers=headers, json={"code": "https://[broken/booking/X"}
    )
    assert bad_link.status_code == 404

    future = await client.post(
        f"{base}/incidents",
        headers=headers,
        json={
            "severity": "LOW",
            "category": "OTHER",
            "occurredAt": (datetime.now(UTC) + timedelta(hours=2)).isoformat(),
            "summary": "Not yet",
            "details": "Wrong date picked",
        },
    )
    assert future.status_code == 422


@pytest.mark.asyncio
async def test_check_in_from_a_phone_with_a_fast_clock_is_accepted(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    _, headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    booking = await _seed_confirmed_booking(
        db_session, batch, seat_count=1, travelers=[{"full_name": "Fast Clock"}]
    )
    res = await client.patch(
        f"/api/admin/bookings/{booking.id}/check-in",
        headers=headers,
        json={
            "checkedIn": True,
            "occurredAt": (datetime.now(UTC) + timedelta(minutes=2)).isoformat(),
        },
    )
    assert res.status_code == 200
    stored = datetime.fromisoformat(res.json()["checkedInAt"].replace("Z", "+00:00"))
    if stored.tzinfo is None:
        stored = stored.replace(tzinfo=UTC)
    assert stored <= datetime.now(UTC)
