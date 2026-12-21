"""Tests for desk booking idempotency keys and booking-to-lead linking/conversion."""

from datetime import date, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    AdminRoleSlug,
    Batch,
    Booking,
    EnquiryLead,
    LeadScore,
    LeadSourceChannel,
    LeadStatus,
    Payment,
    Trip,
)
from tests.test_offline_bookings_and_exports import _auth_headers, _seed_trip_and_batch


async def _seed_second_trip_and_batch(db: AsyncSession) -> tuple[Trip, Batch]:
    trip = Trip(
        slug="trip-b-trek",
        title="Trip B Summit",
        location_summary="Munnar",
        duration_label="2D/1N",
        difficulty="Easy",
        base_price_inr=2500,
        cover_image_url="https://example.com/trip-b.jpg",
        cover_image_alt="Trip B",
        is_published=True,
    )
    db.add(trip)
    await db.flush()
    batch = Batch(
        trip_id=trip.id,
        batch_code="TB-201",
        start_date=date.today() + timedelta(days=15),
        end_date=date.today() + timedelta(days=17),
        price_inr=2500,
        total_seats=50,
        status="OPEN",
        is_published=True,
    )
    db.add(batch)
    await db.commit()
    await db.refresh(batch)
    return trip, batch


@pytest.mark.asyncio
async def test_desk_idempotency_replay_conflict_distinct_and_invalid(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=300, price_inr=3000)
    batch_id = batch.id
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)

    payload = {
        "batchId": str(batch_id),
        "bookingSource": "WHATSAPP",
        "seatCount": 220,
        "leadName": "College Coordinator",
        "leadEmail": "coord@college.edu",
        "leadPhone": "+919845011223",
        "packageId": "pkg-base",
        "amountPaidInr": 100000,
        "paymentMethod": "BANK_TRANSFER",
        "offlinePaymentNote": "NEFT-220",
    }

    # 1. Same Idempotency-Key posted twice -> one booking, 220 seats, one payment row of 100000.
    key_headers = {**ops_headers, "Idempotency-Key": "desk-attempt_1"}
    first = await client.post("/api/admin/bookings/offline", json=payload, headers=key_headers)
    assert first.status_code == 201, first.text
    second = await client.post("/api/admin/bookings/offline", json=payload, headers=key_headers)
    assert second.status_code in {200, 201}, second.text
    assert second.json()["id"] == first.json()["id"]
    assert second.json()["publicReference"] == first.json()["publicReference"]

    db_session.expire_all()
    bookings = list((await db_session.scalars(select(Booking))).all())
    assert len(bookings) == 1
    refreshed_batch = await db_session.get(Batch, batch_id)
    assert refreshed_batch is not None
    assert refreshed_batch.booked_seats == 220
    payments = list(
        (
            await db_session.scalars(select(Payment).where(Payment.booking_id == bookings[0].id))
        ).all()
    )
    assert len(payments) == 1
    assert payments[0].amount_paise == 100000 * 100

    # 2. Same key, different seatCount -> 409.
    changed = {**payload, "seatCount": 10}
    conflict = await client.post("/api/admin/bookings/offline", json=changed, headers=key_headers)
    assert conflict.status_code == 409

    # 3. Different keys -> two bookings.
    other_payload = {**payload, "seatCount": 2, "amountPaidInr": 1000}
    third = await client.post(
        "/api/admin/bookings/offline",
        json=other_payload,
        headers={**ops_headers, "Idempotency-Key": "desk-attempt_2"},
    )
    assert third.status_code == 201, third.text
    assert third.json()["id"] != first.json()["id"]
    db_session.expire_all()
    assert len(list((await db_session.scalars(select(Booking))).all())) == 2

    # 4. Invalid key characters -> 422.
    invalid = await client.post(
        "/api/admin/bookings/offline",
        json=other_payload,
        headers={**ops_headers, "Idempotency-Key": "bad key!@#"},
    )
    assert invalid.status_code == 422


@pytest.mark.asyncio
async def test_desk_booking_with_explicit_enquiry_lead_converts_only_that_lead(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip_a, batch_a = await _seed_trip_and_batch(db_session, total_seats=30, price_inr=3000)
    trip_b, _batch_b = await _seed_second_trip_and_batch(db_session)
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    phone = "+919845099881"

    lead_a = EnquiryLead(
        full_name="Lead A",
        phone=phone,
        interested_trip_slug=trip_a.slug,
        source_channel=LeadSourceChannel.WHATSAPP.value,
        lead_score=LeadScore.WARM.value,
        status=LeadStatus.NEW.value,
    )
    lead_b = EnquiryLead(
        full_name="Lead B",
        phone=phone,
        interested_trip_slug=trip_b.slug,
        source_channel=LeadSourceChannel.INSTAGRAM.value,
        lead_score=LeadScore.WARM.value,
        status=LeadStatus.NEW.value,
    )
    lead_none = EnquiryLead(
        full_name="Lead General",
        phone=phone,
        interested_trip_slug=None,
        source_channel=LeadSourceChannel.WEBSITE_POPUP.value,
        lead_score=LeadScore.LOW.value,
        status=LeadStatus.CONTACTED.value,
    )
    db_session.add_all([lead_a, lead_b, lead_none])
    await db_session.commit()
    lead_a_id, lead_b_id, lead_none_id = lead_a.id, lead_b.id, lead_none.id

    res = await client.post(
        "/api/admin/bookings/offline",
        json={
            "batchId": str(batch_a.id),
            "bookingSource": "WHATSAPP",
            "seatCount": 2,
            "leadName": "Lead A",
            "leadPhone": phone,
            "packageId": "pkg-base",
            "amountPaidInr": 2000,
            "paymentMethod": "UPI_DIRECT",
            "enquiryLeadId": str(lead_a_id),
        },
        headers=ops_headers,
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["enquiryLeadId"] == str(lead_a_id)

    db_session.expire_all()
    booking = (await db_session.scalars(select(Booking))).one()
    assert booking.enquiry_lead_id == lead_a_id
    assert (await db_session.get(EnquiryLead, lead_a_id)).status == LeadStatus.CONVERTED.value
    assert (await db_session.get(EnquiryLead, lead_a_id)).customer_id == booking.customer_id
    assert (await db_session.get(EnquiryLead, lead_b_id)).status == LeadStatus.NEW.value
    assert (await db_session.get(EnquiryLead, lead_none_id)).status == LeadStatus.CONTACTED.value


@pytest.mark.asyncio
async def test_booking_without_explicit_lead_converts_matching_trip_and_untargeted_only(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip_a, batch_a = await _seed_trip_and_batch(db_session, total_seats=30, price_inr=3000)
    trip_a_slug, batch_a_id = trip_a.slug, batch_a.id
    trip_b, _batch_b = await _seed_second_trip_and_batch(db_session)
    trip_b_slug = trip_b.slug
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    phone = "+919845099882"

    lead_a = EnquiryLead(
        full_name="Lead A",
        phone=phone,
        interested_trip_slug=trip_a_slug,
        source_channel=LeadSourceChannel.WHATSAPP.value,
        lead_score=LeadScore.WARM.value,
        status=LeadStatus.NEW.value,
    )
    lead_b = EnquiryLead(
        full_name="Lead B",
        phone=phone,
        interested_trip_slug=trip_b_slug,
        source_channel=LeadSourceChannel.INSTAGRAM.value,
        lead_score=LeadScore.WARM.value,
        status=LeadStatus.NEW.value,
    )
    lead_none = EnquiryLead(
        full_name="Lead General",
        phone=phone,
        interested_trip_slug=None,
        source_channel=LeadSourceChannel.WEBSITE_POPUP.value,
        lead_score=LeadScore.LOW.value,
        status=LeadStatus.QUALIFIED.value,
    )
    db_session.add_all([lead_a, lead_b, lead_none])
    await db_session.commit()
    lead_a_id, lead_b_id, lead_none_id = lead_a.id, lead_b.id, lead_none.id

    # Desk booking without enquiryLeadId on trip A converts lead A + untargeted lead, not lead B.
    desk_res = await client.post(
        "/api/admin/bookings/offline",
        json={
            "batchId": str(batch_a_id),
            "bookingSource": "PHONE",
            "seatCount": 1,
            "leadName": "Lead A",
            "leadPhone": phone,
            "packageId": "pkg-base",
            "amountPaidInr": 1000,
            "paymentMethod": "CASH",
        },
        headers=ops_headers,
    )
    assert desk_res.status_code == 201, desk_res.text

    db_session.expire_all()
    assert (await db_session.get(EnquiryLead, lead_a_id)).status == LeadStatus.CONVERTED.value
    assert (await db_session.get(EnquiryLead, lead_none_id)).status == LeadStatus.CONVERTED.value
    assert (await db_session.get(EnquiryLead, lead_b_id)).status == LeadStatus.NEW.value
    desk_booking = (await db_session.scalars(select(Booking))).one()
    # Two leads converted, so enquiry_lead_id is ambiguous and left unset.
    assert desk_booking.enquiry_lead_id is None

    # Online booking on trip A with a single matching lead links enquiry_lead_id to it.
    phone2 = "+919845099883"
    single_lead = EnquiryLead(
        full_name="Online Lead",
        phone=phone2,
        interested_trip_slug=trip_a_slug,
        source_channel=LeadSourceChannel.WEBSITE_POPUP.value,
        lead_score=LeadScore.WARM.value,
        status=LeadStatus.NEW.value,
    )
    db_session.add(single_lead)
    await db_session.commit()
    single_lead_id = single_lead.id

    online_res = await client.post(
        "/api/public/bookings",
        json={
            "batchId": str(batch_a_id),
            "seatCount": 1,
            "leadName": "Online Lead",
            "leadEmail": "online@example.com",
            "leadPhone": phone2,
            "packageId": "pkg-base",
        },
    )
    assert online_res.status_code == 201, online_res.text
    online_id = online_res.json()["id"]

    db_session.expire_all()
    assert (await db_session.get(EnquiryLead, single_lead_id)).status == LeadStatus.CONVERTED.value
    online_booking = (
        await db_session.scalars(select(Booking).where(Booking.public_reference.is_not(None)))
    ).all()
    matched = [b for b in online_booking if str(b.id) == online_id]
    assert len(matched) == 1
    assert matched[0].enquiry_lead_id == single_lead_id


@pytest.mark.asyncio
async def test_replay_after_later_collection_still_returns_the_same_booking(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=300, price_inr=3000)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    payload = {
        "batchId": str(batch.id),
        "seatCount": 220,
        "leadName": "College Coordinator",
        "leadPhone": "+919845011224",
        "packageId": "pkg-base",
        "amountPaidInr": 100000,
    }
    headers = {**ops, "Idempotency-Key": "late-collection"}
    first = await client.post("/api/admin/bookings/offline", json=payload, headers=headers)
    assert first.status_code == 201, first.text
    paid = await client.post(
        f"/api/admin/bookings/{first.json()['id']}/record-payment",
        headers=ops,
        json={"method": "CASH", "amountInr": 50000},
    )
    assert paid.status_code == 200, paid.text
    replay = await client.post("/api/admin/bookings/offline", json=payload, headers=headers)
    assert replay.status_code in {200, 201}, replay.text
    assert replay.json()["id"] == first.json()["id"]


@pytest.mark.asyncio
async def test_public_checkout_cannot_use_the_desk_key_prefix(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    res = await client.post(
        "/api/public/bookings",
        headers={"Idempotency-Key": "desk:someone:abc"},
        json={
            "batchId": str(batch.id),
            "seatCount": 1,
            "leadName": "Public Buyer",
            "leadEmail": "buyer@example.com",
            "leadPhone": "+919845011225",
        },
    )
    assert res.status_code == 422, res.text


@pytest.mark.asyncio
async def test_trek_leader_cannot_convert_an_enquiry_by_id(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    lead = EnquiryLead(
        full_name="Private Enquiry",
        phone="+919845011226",
        interested_trip_slug=trip.slug,
        source_channel=LeadSourceChannel.INSTAGRAM.value,
        lead_score=LeadScore.WARM.value,
        status=LeadStatus.NEW.value,
    )
    db_session.add(lead)
    await db_session.commit()
    leader = await _auth_headers(db_session, role_slug=AdminRoleSlug.TREK_LEADER)
    res = await client.post(
        "/api/admin/bookings/offline",
        headers=leader,
        json={
            "batchId": str(batch.id),
            "seatCount": 1,
            "leadName": "Walk In",
            "leadPhone": "+919845011227",
            "packageId": "pkg-base",
            "enquiryLeadId": str(lead.id),
        },
    )
    assert res.status_code == 403, res.text
    await db_session.refresh(lead)
    assert lead.status == LeadStatus.NEW.value
