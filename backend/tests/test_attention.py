"""Tests for GET /api/admin/attention live role-scoped operational alerts."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import (
    AdminRoleSlug,
    Booking,
    BookingSource,
    BookingStatus,
    EnquiryLead,
    LeadScore,
    LeadSourceChannel,
    LeadStatus,
    Review,
    SiteSettings,
    Traveler,
    TripQuestion,
)
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


@pytest.mark.asyncio
async def test_attention_items_appear_and_disappear_when_fixed(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    trip.requires_permit = True
    batch.start_date = today_ist() + timedelta(days=2)
    batch.end_date = today_ist() + timedelta(days=4)
    batch.booked_seats = 2
    batch.coordinator_admin_id = None

    leader, leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, finance_headers = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, content_headers = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)

    db_session.add(SiteSettings(site_title="Raw Escape", online_booking_enabled=False))

    booking = Booking(
        public_reference=f"RE-{uuid.uuid4().hex[:8].upper()}",
        batch_id=batch.id,
        status=BookingStatus.CONFIRMED.value,
        seat_count=2,
        unit_price_inr=3000,
        subtotal_inr=6000,
        total_amount_inr=6000,
        upfront_amount_inr=4000,
        balance_due_inr=2000,
        lead_name="Riya",
        lead_email="riya@example.com",
        lead_phone="+919845098450",
        booking_source=BookingSource.WHATSAPP.value,
        forest_permit_taken=False,
    )
    db_session.add(booking)
    await db_session.flush()
    db_session.add(
        Traveler(
            booking_id=booking.id,
            full_name="Riya",
            id_proof_type="AADHAAR",
            id_proof_number="1234",
            emergency_contact_name="Mom",
            emergency_contact_phone="+919800000001",
            forest_permit_taken=False,
        )
    )
    db_session.add(
        Booking(
            public_reference=f"RE-{uuid.uuid4().hex[:8].upper()}",
            batch_id=batch.id,
            status=BookingStatus.REFUND_PENDING.value,
            seat_count=1,
            unit_price_inr=3000,
            subtotal_inr=3000,
            total_amount_inr=3000,
            upfront_amount_inr=3000,
            balance_due_inr=0,
            lead_name="Refunder",
            lead_email="r@example.com",
            lead_phone="+919845098451",
            booking_source=BookingSource.WEBSITE.value,
        )
    )
    stale_lead = EnquiryLead(
        full_name="Stale Lead",
        phone="+919811122233",
        source_channel=LeadSourceChannel.WEBSITE_POPUP.value,
        lead_score=LeadScore.HOT.value,
        status=LeadStatus.NEW.value,
    )
    db_session.add(stale_lead)
    await db_session.flush()
    stale_lead.created_at = datetime.now(UTC) - timedelta(hours=30)

    db_session.add(
        Review(
            author_name="Happy Trekker",
            trip_title=trip.title,
            rating=5,
            comment="Loved every bit of the trail and the team support.",
            source="CUSTOMER",
            is_active=False,
            approved_at=None,
        )
    )
    db_session.add(
        TripQuestion(
            trip_id=trip.id,
            asker_name="Curious",
            question_text="Is water available on the summit trail?",
            status="PENDING",
        )
    )
    await db_session.commit()

    # Role filtering checks.
    ops_items = (await client.get("/api/admin/attention", headers=ops_headers)).json()
    ops_keys = {i["key"] for i in ops_items}
    assert {
        "leader_missing",
        "departure_blocked",
        "balance_due",
        "details_missing",
        "permits_pending",
        "leads_waiting",
        "questions_pending",
        "online_booking_paused",
    }.issubset(ops_keys)
    assert "reviews_pending" not in ops_keys
    departure = next(i for i in ops_items if i["key"] == "departure_blocked")
    assert departure["id"] == f"departure_blocked:{batch.id}"
    assert departure["why"] and departure["action"] and departure["calculatedAt"]
    assert "Trek leader assigned: No trek leader assigned" in departure["figures"]
    # New business alerts stay silent until a super admin switches them on.
    assert not {"demand_slow", "below_break_even"} & ops_keys
    assert "refunds_pending" not in ops_keys

    fin_keys = {
        i["key"] for i in (await client.get("/api/admin/attention", headers=finance_headers)).json()
    }
    assert {"balance_due", "refunds_pending"} == fin_keys

    content_keys = {
        i["key"] for i in (await client.get("/api/admin/attention", headers=content_headers)).json()
    }
    assert {"reviews_pending", "questions_pending", "content_gaps"} == content_keys

    # Unassigned leader sees no batch items.
    leader_items = (await client.get("/api/admin/attention", headers=leader_headers)).json()
    assert leader_items == []

    # Fix leader, balance, permit, and lead one by one.
    batch.coordinator_admin_id = leader.id
    await db_session.commit()
    ops_items = (await client.get("/api/admin/attention", headers=ops_headers)).json()
    ops_keys = {i["key"] for i in ops_items}
    assert "leader_missing" not in ops_keys
    # Leader now sees their departure items.
    leader_keys = {
        i["key"] for i in (await client.get("/api/admin/attention", headers=leader_headers)).json()
    }
    assert {"balance_due", "permits_pending", "departure_blocked", "details_missing"} == leader_keys

    booking.balance_due_inr = 0
    await db_session.commit()
    ops_items = (await client.get("/api/admin/attention", headers=ops_headers)).json()
    ops_keys = {i["key"] for i in ops_items}
    assert "balance_due" not in ops_keys

    booking.forest_permit_taken = True
    await db_session.commit()
    ops_items = (await client.get("/api/admin/attention", headers=ops_headers)).json()
    ops_keys = {i["key"] for i in ops_items}
    assert "permits_pending" not in ops_keys

    stale_lead.status = LeadStatus.CONTACTED.value
    await db_session.commit()
    ops_items = (await client.get("/api/admin/attention", headers=ops_headers)).json()
    ops_keys = {i["key"] for i in ops_items}
    assert "leads_waiting" not in ops_keys
