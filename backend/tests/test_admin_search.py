"""Tests for POST /api/admin/search and POST /api/admin/customers/lookup."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import (
    AdminRoleSlug,
    Batch,
    Booking,
    BookingSource,
    BookingStatus,
    EnquiryLead,
    LeadScore,
    LeadSourceChannel,
    LeadStatus,
)
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


@pytest.mark.asyncio
async def test_admin_search_role_filtering_and_wildcard_escaping(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch_a = await _seed_trip_and_batch(db_session, total_seats=10)
    leader_a, leader_a_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, finance_headers = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, content_headers = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)
    _, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)

    batch_a.coordinator_admin_id = leader_a.id
    batch_b = Batch(
        trip_id=trip.id,
        batch_code="OFF-999",
        start_date=today_ist() + timedelta(days=20),
        end_date=today_ist() + timedelta(days=22),
        price_inr=3000,
        total_seats=10,
        status="OPEN",
    )
    db_session.add(batch_b)
    await db_session.flush()

    b_a = Booking(
        public_reference="RE-ALPHA1",
        batch_id=batch_a.id,
        status=BookingStatus.CONFIRMED.value,
        seat_count=1,
        unit_price_inr=3000,
        subtotal_inr=3000,
        total_amount_inr=3000,
        upfront_amount_inr=3000,
        balance_due_inr=0,
        lead_name="Alpha_User",
        lead_email="alpha@example.com",
        lead_phone="+91 98450-12345",
        booking_source=BookingSource.WHATSAPP.value,
    )
    b_b = Booking(
        public_reference="RE-ALPHA2",
        batch_id=batch_b.id,
        status=BookingStatus.CONFIRMED.value,
        seat_count=1,
        unit_price_inr=3000,
        subtotal_inr=3000,
        total_amount_inr=3000,
        upfront_amount_inr=3000,
        balance_due_inr=0,
        lead_name="AlphaXUser",
        lead_email="alphax@example.com",
        lead_phone="+919845099999",
        booking_source=BookingSource.WHATSAPP.value,
    )
    db_session.add_all([b_a, b_b])
    db_session.add(
        EnquiryLead(
            full_name="Alpha Lead",
            phone="+919845012345",
            interested_trip_slug=trip.slug,
            source_channel=LeadSourceChannel.WEBSITE_POPUP.value,
            lead_score=LeadScore.WARM.value,
            status=LeadStatus.NEW.value,
        )
    )
    await db_session.commit()

    # Literal underscore does not act as wildcard.
    wild = (
        await client.post("/api/admin/search", headers=ops_headers, json={"query": "Alpha_User"})
    ).json()["results"]
    assert [r["reference"] for r in wild if r["kind"] == "booking"] == ["RE-ALPHA1"]
    # Phone number is never in booking subtitle.
    assert "98450" not in wild[0]["subtitle"]

    # Digit match finds formatted phone numbers.
    phone_hits = (
        await client.post("/api/admin/search", headers=ops_headers, json={"query": "9845012345"})
    ).json()["results"]
    assert {r["kind"] for r in phone_hits} == {"booking", "lead"}

    # Super admin sees staff too; ops does not.
    ops_staff = (
        await client.post("/api/admin/search", headers=ops_headers, json={"query": "rawescape.in"})
    ).json()["results"]
    assert not any(r["kind"] == "staff" for r in ops_staff)
    super_staff = (
        await client.post(
            "/api/admin/search", headers=super_headers, json={"query": "rawescape.in"}
        )
    ).json()["results"]
    assert any(r["kind"] == "staff" for r in super_staff)

    # Content manager sees trips only.
    content_hits = (
        await client.post("/api/admin/search", headers=content_headers, json={"query": "Offline"})
    ).json()["results"]
    assert {r["kind"] for r in content_hits} == {"trip"}

    # Finance sees bookings and batches, no trips/leads/staff.
    fin_hits = (
        await client.post("/api/admin/search", headers=finance_headers, json={"query": "Alpha"})
    ).json()["results"]
    assert {r["kind"] for r in fin_hits} == {"booking"}

    # Trek leader is scoped to coordinated batch bookings/batches and skips trips.
    leader_hits = (
        await client.post("/api/admin/search", headers=leader_a_headers, json={"query": "Alpha"})
    ).json()["results"]
    assert [r["reference"] for r in leader_hits] == ["RE-ALPHA1"]
    leader_trip_hits = (
        await client.post("/api/admin/search", headers=leader_a_headers, json={"query": "Offline"})
    ).json()["results"]
    assert not any(r["kind"] == "trip" for r in leader_trip_hits)
    assert all(r["batchId"] == str(batch_a.id) for r in leader_trip_hits)

    # Percent wildcard is escaped safely.
    pct_hits = (
        await client.post("/api/admin/search", headers=ops_headers, json={"query": "%%"})
    ).json()["results"]
    assert pct_hits == []


@pytest.mark.asyncio
async def test_customer_lookup_formats_duplicate_and_rbac(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, upcoming = await _seed_trip_and_batch(db_session, total_seats=10)
    past = Batch(
        trip_id=trip.id,
        batch_code="PAST-LOOKUP",
        start_date=today_ist() - timedelta(days=20),
        end_date=today_ist() - timedelta(days=15),
        price_inr=3000,
        total_seats=10,
        status="COMPLETED",
    )
    db_session.add(past)
    await db_session.flush()

    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)

    # Older completed booking stored with 0-prefix format.
    b_past = Booking(
        public_reference=f"RE-{uuid.uuid4().hex[:8].upper()}",
        batch_id=past.id,
        status=BookingStatus.COMPLETED.value,
        seat_count=1,
        unit_price_inr=3000,
        subtotal_inr=3000,
        total_amount_inr=3000,
        upfront_amount_inr=3000,
        balance_due_inr=0,
        lead_name="Old Name",
        lead_email="old@example.com",
        lead_phone="09845012345",
        pickup_point="Thrissur",
        booking_source=BookingSource.PHONE.value,
    )
    # Newer active booking on upcoming batch stored with spaces/dashes.
    b_now = Booking(
        public_reference=f"RE-{uuid.uuid4().hex[:8].upper()}",
        batch_id=upcoming.id,
        status=BookingStatus.CONFIRMED.value,
        seat_count=2,
        unit_price_inr=3000,
        subtotal_inr=6000,
        total_amount_inr=6000,
        upfront_amount_inr=6000,
        balance_due_inr=0,
        lead_name="New Name",
        lead_email="new@example.com",
        lead_phone="+91 98450-12345",
        package_pickup_location="Kochi",
        booking_source=BookingSource.WHATSAPP.value,
    )
    db_session.add_all([b_past, b_now])
    await db_session.flush()
    b_past.created_at = datetime.now(UTC) - timedelta(days=20)
    await db_session.commit()

    # Leader forbidden.
    assert (
        await client.post(
            "/api/admin/customers/lookup",
            headers=leader_headers,
            json={"phone": "9845012345"},
        )
    ).status_code == 403

    # Invalid phone 422.
    assert (
        await client.post(
            "/api/admin/customers/lookup",
            headers=ops_headers,
            json={"phone": "12345"},
        )
    ).status_code == 422

    # Not found -> 200 found: false.
    not_found = await client.post(
        "/api/admin/customers/lookup",
        headers=ops_headers,
        json={"phone": "9876543210"},
    )
    assert not_found.status_code == 200
    assert not_found.json()["found"] is False

    # Found across different formats + duplicate flagged on batchId.
    found = await client.post(
        "/api/admin/customers/lookup",
        headers=ops_headers,
        json={"phone": "919845012345", "batchId": str(upcoming.id)},
    )
    assert found.status_code == 200
    data = found.json()
    assert data["found"] is True
    assert data["name"] == "New Name"
    assert data["email"] == "new@example.com"
    assert data["lastPickupPoint"] == "Kochi"
    assert data["tripsCount"] == 1
    assert data["bookingsCount"] == 2
    assert data["lastTripTitle"] == trip.title
    assert len(data["activeOnBatch"]) == 1
    assert data["activeOnBatch"][0]["publicReference"] == b_now.public_reference
    assert data["activeOnBatch"][0]["seatCount"] == 2
