"""Tests for booking transfer, no-show, offline refunds, bulk ops, notes, timeline, receipt PDF."""

import uuid
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import (
    AdminNotification,
    AdminRoleSlug,
    AuditLog,
    Batch,
    Booking,
    BookingSource,
    BookingStatus,
    Payment,
    PaymentPurpose,
    Refund,
    SiteSettings,
    Traveler,
    Trip,
)
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


async def _seed_booking(
    db: AsyncSession,
    batch: Batch,
    *,
    seat_count: int = 2,
    total_inr: int = 6000,
    balance_due_inr: int = 0,
    status: str = BookingStatus.CONFIRMED.value,
    lead_name: str = "Asha Menon",
    travelers: list[dict] | None = None,
) -> Booking:
    now = datetime.now(UTC)
    booking = Booking(
        public_reference=f"RE-{uuid.uuid4().hex[:8].upper()}",
        batch_id=batch.id,
        status=status,
        seat_count=seat_count,
        unit_price_inr=total_inr // seat_count,
        subtotal_inr=total_inr,
        total_amount_inr=total_inr,
        upfront_amount_inr=total_inr - balance_due_inr,
        balance_due_inr=balance_due_inr,
        lead_name=lead_name,
        lead_email="asha@example.com",
        lead_phone="+919845012345",
        booking_source=BookingSource.WHATSAPP.value,
        confirmed_at=now if status == BookingStatus.CONFIRMED.value else None,
        pass_access_token=uuid.uuid4().hex,
    )
    db.add(booking)
    await db.flush()
    for t in travelers or [{"full_name": lead_name}]:
        db.add(Traveler(booking_id=booking.id, **t))
    if status in {
        BookingStatus.CONFIRMED.value,
        BookingStatus.PARTIALLY_REFUNDED.value,
    }:
        batch.booked_seats += seat_count
        if batch.seats_left == 0 and batch.status == "OPEN":
            batch.status = "FULL"
    await db.commit()
    await db.refresh(booking)
    return booking


@pytest.mark.asyncio
async def test_transfer_rules_seat_conservation_money_untouched_and_notifications(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, src_batch = await _seed_trip_and_batch(db_session, total_seats=4)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    leader_old, leader_old_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    leader_new, _ = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    _, finance_headers = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)

    src_batch.coordinator_admin_id = leader_old.id
    dst_batch = Batch(
        trip_id=trip.id,
        batch_code="DST-1",
        start_date=today_ist() + timedelta(days=15),
        end_date=today_ist() + timedelta(days=17),
        price_inr=9999,
        total_seats=4,
        status="OPEN",
        coordinator_admin_id=leader_new.id,
    )
    full_batch = Batch(
        trip_id=trip.id,
        batch_code="FULL-1",
        start_date=today_ist() + timedelta(days=15),
        end_date=today_ist() + timedelta(days=17),
        price_inr=3000,
        total_seats=2,
        booked_seats=2,
        status="FULL",
    )
    closed_batch = Batch(
        trip_id=trip.id,
        batch_code="CLOSED-1",
        start_date=today_ist() + timedelta(days=15),
        end_date=today_ist() + timedelta(days=17),
        price_inr=3000,
        total_seats=5,
        status="CLOSED",
    )
    departed_batch = Batch(
        trip_id=trip.id,
        batch_code="PAST-1",
        start_date=today_ist() - timedelta(days=1),
        end_date=today_ist() + timedelta(days=1),
        price_inr=3000,
        total_seats=5,
        status="OPEN",
    )
    other_trip = Trip(
        slug="other-trip-transfer",
        title="Other Trip",
        location_summary="Wayanad",
        duration_label="2D/1N",
        base_price_inr=3000,
        cover_image_url="https://example.com/c.jpg",
        cover_image_alt="Cover",
    )
    db_session.add_all([dst_batch, full_batch, closed_batch, departed_batch, other_trip])
    await db_session.flush()
    other_batch = Batch(
        trip_id=other_trip.id,
        batch_code="OTHER-1",
        start_date=today_ist() + timedelta(days=15),
        end_date=today_ist() + timedelta(days=17),
        price_inr=3000,
        total_seats=5,
        status="OPEN",
    )
    db_session.add(other_batch)
    await db_session.commit()

    booking = await _seed_booking(
        db_session,
        src_batch,
        seat_count=2,
        total_inr=6000,
        balance_due_inr=1000,
        travelers=[
            {
                "full_name": "Traveller One",
                "checked_in_at": datetime.now(UTC),
                "no_show_at": datetime.now(UTC),
                "forest_permit_taken": True,
            },
            {"full_name": "Traveller Two", "forest_permit_taken": True},
        ],
    )
    booking.forest_permit_taken = True
    booking.checked_in_at = datetime.now(UTC)
    db_session.add(
        Payment(
            booking_id=booking.id,
            provider="offline_upi",
            provider_order_id=f"offline_{uuid.uuid4().hex}",
            amount_paise=500000,
            status="CAPTURED",
            captured_at=datetime.now(UTC),
        )
    )
    await db_session.commit()

    # Role checks.
    assert (
        await client.post(
            f"/api/admin/bookings/{booking.id}/transfer",
            headers=finance_headers,
            json={"targetBatchId": str(dst_batch.id), "reason": "Date change"},
        )
    ).status_code == 403
    assert (
        await client.post(
            f"/api/admin/bookings/{booking.id}/transfer",
            headers=leader_old_headers,
            json={"targetBatchId": str(dst_batch.id), "reason": "Date change"},
        )
    ).status_code == 403

    # Rejected targets: full, closed, departed, other trip.
    for bad in (full_batch, closed_batch, departed_batch, other_batch):
        res = await client.post(
            f"/api/admin/bookings/{booking.id}/transfer",
            headers=ops_headers,
            json={"targetBatchId": str(bad.id), "reason": "Date change"},
        )
        assert res.status_code == 409, bad.batch_code

    # Valid transfer.
    ok = await client.post(
        f"/api/admin/bookings/{booking.id}/transfer",
        headers=ops_headers,
        json={"targetBatchId": str(dst_batch.id), "reason": "Customer requested"},
    )
    assert ok.status_code == 200
    body = ok.json()
    assert body["batchId"] == str(dst_batch.id)
    assert body["totalAmountInr"] == 6000
    assert body["balanceDueInr"] == 1000
    assert body["checkedInAt"] is None
    assert body["forestPermitTaken"] is False
    assert all(
        t["checkedInAt"] is None and t["noShowAt"] is None and not t["forestPermitTaken"]
        for t in body["travelers"]
    )

    await db_session.refresh(src_batch)
    await db_session.refresh(dst_batch)
    assert src_batch.booked_seats == 0
    assert dst_batch.booked_seats == 2

    # Notifications sent to both coordinators without customer name.
    notes = (
        await db_session.execute(select(AdminNotification))
    ).scalars().all()
    assert {n.admin_user_id for n in notes} == {leader_old.id, leader_new.id}
    assert all("Asha" not in n.title and booking.public_reference in n.title for n in notes)


@pytest.mark.asyncio
async def test_no_show_rules_and_checkin_clears_no_show(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, future_batch = await _seed_trip_and_batch(db_session, total_seats=5)
    leader, leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    _, other_leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    future_batch.coordinator_admin_id = leader.id
    await db_session.commit()

    booking = await _seed_booking(
        db_session, future_batch, seat_count=1, travelers=[{"full_name": "Ravi"}]
    )
    traveler_id = (
        await db_session.scalar(select(Traveler.id).where(Traveler.booking_id == booking.id))
    )
    assert traveler_id is not None

    # Before start_date -> 409.
    assert (
        await client.patch(
            f"/api/admin/bookings/{booking.id}/no-show",
            headers=ops_headers,
            json={"travelerId": str(traveler_id), "noShow": True},
        )
    ).status_code == 409

    # Move batch to today.
    future_batch.start_date = today_ist()
    await db_session.commit()

    # Other leader is scoped out (404).
    assert (
        await client.patch(
            f"/api/admin/bookings/{booking.id}/no-show",
            headers=other_leader_headers,
            json={"travelerId": str(traveler_id), "noShow": True},
        )
    ).status_code == 404

    # Assigned leader marks no-show.
    marked = await client.patch(
        f"/api/admin/bookings/{booking.id}/no-show",
        headers=leader_headers,
        json={"travelerId": str(traveler_id), "noShow": True},
    )
    assert marked.status_code == 200
    assert marked.json()["travelers"][0]["noShowAt"] is not None

    # Checking in clears no_show_at.
    checked = await client.patch(
        f"/api/admin/bookings/{booking.id}/check-in",
        headers=leader_headers,
        json={"checkedIn": True, "travelerId": str(traveler_id)},
    )
    assert checked.status_code == 200
    assert checked.json()["travelers"][0]["noShowAt"] is None
    assert checked.json()["travelers"][0]["checkedInAt"] is not None

    # Checked-in traveler cannot be marked no-show.
    assert (
        await client.patch(
            f"/api/admin/bookings/{booking.id}/no-show",
            headers=leader_headers,
            json={"travelerId": str(traveler_id), "noShow": True},
        )
    ).status_code == 409


@pytest.mark.asyncio
async def test_offline_refund_partial_full_idempotency_and_online_payment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=2)
    _, finance_headers = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    # Money paid through Razorpay can also be returned by UPI, cash or bank transfer.
    gw_booking = await _seed_booking(db_session, batch, seat_count=1, total_inr=3000)
    db_session.add(
        Payment(
            booking_id=gw_booking.id,
            provider="razorpay",
            provider_order_id="order_gw_1",
            provider_payment_id="pay_gw_1",
            amount_paise=300000,
            status="CAPTURED",
            purpose=PaymentPurpose.BOOKING.value,
            captured_at=datetime.now(UTC),
        )
    )
    await db_session.commit()

    assert (
        await client.post(
            f"/api/admin/bookings/{gw_booking.id}/offline-refund",
            headers={**finance_headers, "Idempotency-Key": "gw-refund-key-1"},
            json={"amountInr": "500.00", "method": "UPI", "reason": "Test refund"},
        )
    ).status_code == 200

    # Offline booking with 1 seat (batch becomes FULL).
    off_booking = await _seed_booking(db_session, batch, seat_count=1, total_inr=3000)
    db_session.add(
        Payment(
            booking_id=off_booking.id,
            provider="offline_upi",
            provider_order_id=f"offline_{uuid.uuid4().hex}",
            amount_paise=200000,
            status="CAPTURED",
            purpose=PaymentPurpose.BOOKING.value,
            captured_at=datetime.now(UTC) - timedelta(hours=2),
        )
    )
    db_session.add(
        Payment(
            booking_id=off_booking.id,
            provider="offline_cash",
            provider_order_id=f"offline_{uuid.uuid4().hex}",
            amount_paise=100000,
            status="CAPTURED",
            purpose=PaymentPurpose.BALANCE.value,
            captured_at=datetime.now(UTC) - timedelta(hours=1),
        )
    )
    await db_session.commit()
    assert batch.status == "FULL"

    # Ops manager cannot refund (403).
    assert (
        await client.post(
            f"/api/admin/bookings/{off_booking.id}/offline-refund",
            headers={**ops_headers, "Idempotency-Key": "ops-denied-key"},
            json={"amountInr": "500.00", "method": "CASH", "reason": "Cancel"},
        )
    ).status_code == 403

    # The payments view reports exactly what the refund endpoint will accept.
    payments = (
        await client.get(
            f"/api/admin/bookings/{off_booking.id}/payments", headers=finance_headers
        )
    ).json()
    assert payments["offlineRefundablePaise"] == 300000
    assert [p["provider"] for p in payments["payments"]] == ["Cash (offline)", "UPI (offline)"]
    gateway_only = await client.get(
        f"/api/admin/bookings/{gw_booking.id}/payments", headers=finance_headers
    )
    assert gateway_only.json()["offlineRefundablePaise"] == 250000

    # Over-amount rejected.
    assert (
        await client.post(
            f"/api/admin/bookings/{off_booking.id}/offline-refund",
            headers={**finance_headers, "Idempotency-Key": "over-amount-key"},
            json={"amountInr": "3001.00", "method": "UPI", "reason": "Too much"},
        )
    ).status_code == 409

    # Partial refund.
    r1 = await client.post(
        f"/api/admin/bookings/{off_booking.id}/offline-refund",
        headers={**finance_headers, "Idempotency-Key": "partial-refund-01"},
        json={"amountInr": "1000.00", "method": "UPI", "reason": "Partial cancel"},
    )
    assert r1.status_code == 200
    assert r1.json()["bookingStatus"] == BookingStatus.PARTIALLY_REFUNDED.value
    assert r1.json()["refundedPaise"] == 100000
    assert r1.json()["idempotentReplay"] is False

    # Replay with same idempotency key does NOT create a second refund.
    r1_dup = await client.post(
        f"/api/admin/bookings/{off_booking.id}/offline-refund",
        headers={**finance_headers, "Idempotency-Key": "partial-refund-01"},
        json={"amountInr": "1000.00", "method": "UPI", "reason": "Partial cancel"},
    )
    assert r1_dup.status_code == 200
    assert r1_dup.json()["idempotentReplay"] is True
    assert (
        await db_session.scalar(
            select(func.count()).select_from(Refund).where(Refund.booking_id == off_booking.id)
        )
        == 1
    )

    # Full remaining refund spreads across oldest + balance payment and releases seats once.
    r2 = await client.post(
        f"/api/admin/bookings/{off_booking.id}/offline-refund",
        headers={**finance_headers, "Idempotency-Key": "final-refund-0002"},
        json={"amountInr": "2000.00", "method": "BANK_TRANSFER", "reason": "Full cancel"},
    )
    assert r2.status_code == 200
    assert r2.json()["bookingStatus"] == BookingStatus.REFUNDED.value
    assert len(r2.json()["refundIds"]) == 2
    await db_session.refresh(batch)
    assert batch.booked_seats == 1  # only gw_booking remains
    assert batch.status == "OPEN"


@pytest.mark.asyncio
async def test_bulk_partial_failure_notes_timeline_and_receipt_pdf(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    leader, leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    batch.coordinator_admin_id = leader.id
    db_session.add(
        SiteSettings(
            site_title="Raw <Escape>",
            contact_email="hi@rawescape.in",
            contact_phone="+919800000000",
        )
    )
    await db_session.commit()

    b_ok = await _seed_booking(
        db_session, batch, seat_count=1, total_inr=3000, lead_name="<script>alert(1)</script>"
    )
    b_ok_id = b_ok.id
    missing_id = uuid.uuid4()

    # Bulk check-in with one valid and one missing booking.
    bulk = await client.post(
        "/api/admin/bookings/bulk",
        headers=ops_headers,
        json={"action": "check_in", "bookingIds": [str(b_ok_id), str(missing_id)]},
    )
    assert bulk.status_code == 200
    res_map = {r["id"]: r for r in bulk.json()["results"]}
    assert res_map[str(b_ok_id)]["ok"] is True
    assert res_map[str(missing_id)]["ok"] is False

    # Notes: audit must not include note text.
    note_text = "SECRET_MEDICAL_NOTE_123"
    n_res = await client.post(
        f"/api/admin/bookings/{b_ok_id}/notes",
        headers=leader_headers,
        json={"body": note_text},
    )
    assert n_res.status_code == 201
    audit = await db_session.scalar(
        select(AuditLog).where(AuditLog.action == "booking.note_added")
    )
    assert audit is not None
    assert note_text not in str(audit.details)

    # Timeline hides refund amounts from trek leaders.
    db_session.add(
        Payment(
            booking_id=b_ok_id,
            provider="razorpay",
            provider_order_id="order_cap_1",
            provider_payment_id="pay_cap_1",
            amount_paise=300000,
            status="CAPTURED",
            captured_at=datetime.now(UTC),
        )
    )
    db_session.add(
        Payment(
            booking_id=b_ok_id,
            provider="razorpay",
            provider_order_id="order_uncap_1",
            amount_paise=999900,
            status="CREATED",
        )
    )
    await db_session.flush()
    pay_id = await db_session.scalar(
        select(Payment.id).where(Payment.provider_order_id == "order_cap_1")
    )
    db_session.add(
        Refund(
            booking_id=b_ok_id,
            payment_id=pay_id,
            provider_refund_id="rfnd_1",
            amount_paise=77700,
            status="PROCESSED",
            reason="Test",
            processed_at=datetime.now(UTC),
        )
    )
    await db_session.commit()

    tl_leader = (
        await client.get(f"/api/admin/bookings/{b_ok_id}/timeline", headers=leader_headers)
    ).json()
    refund_items = [i for i in tl_leader if i["kind"] == "refund"]
    assert refund_items and "777" not in refund_items[0]["title"]
    leader_payments = (
        await client.get(f"/api/admin/bookings/{b_ok_id}/payments", headers=leader_headers)
    ).json()
    assert leader_payments["refunds"][0]["amountPaise"] is None
    assert leader_payments["offlineRefundablePaise"] == 0

    tl_ops = (
        await client.get(f"/api/admin/bookings/{b_ok_id}/timeline", headers=ops_headers)
    ).json()
    refund_items_ops = [i for i in tl_ops if i["kind"] == "refund"]
    assert refund_items_ops and "777" in refund_items_ops[0]["title"]

    # Receipt PDF excludes uncaptured payments, escapes HTML, and has no GST / tax invoice text.
    captured_html: dict[str, str] = {}

    class FakeHTML:
        def __init__(self, string: str) -> None:
            captured_html["html"] = string

        def write_pdf(self) -> bytes:
            return b"%PDF-1.4 fake"

    with patch("weasyprint.HTML", FakeHTML):
        pdf = await client.get(
            f"/api/admin/bookings/{b_ok_id}/receipt.pdf", headers=ops_headers
        )
    assert pdf.status_code == 200
    assert pdf.content.startswith(b"%PDF")
    rendered = captured_html["html"]
    assert "Payment statement" in rendered
    assert "payment receipt" not in rendered.lower()
    assert "9,999.00" not in rendered
    assert "3,000.00" in rendered
    assert "<script>" not in rendered
    assert "&lt;script&gt;" in rendered
    assert "gst" not in rendered.lower()
    assert "tax invoice" not in rendered.lower()
    assert (
        await client.get(f"/api/admin/bookings/{b_ok_id}/receipt.pdf", headers=leader_headers)
    ).status_code == 403


@pytest.mark.asyncio
async def test_bulk_continues_after_a_failure(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    leader, leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    batch.coordinator_admin_id = leader.id
    await db_session.commit()
    cancelled = await _seed_booking(
        db_session, batch, seat_count=1, total_inr=3000, status=BookingStatus.CANCELLED.value
    )
    good = await _seed_booking(db_session, batch, seat_count=1, total_inr=3000)
    good_id, cancelled_id = good.id, cancelled.id

    res = await client.post(
        "/api/admin/bookings/bulk",
        headers=leader_headers,
        json={
            "action": "check_in",
            "bookingIds": [str(uuid.uuid4()), str(cancelled_id), str(good_id)],
        },
    )
    assert res.status_code == 200
    assert [r["ok"] for r in res.json()["results"]] == [False, False, True]


@pytest.mark.asyncio
async def test_receipt_shows_no_debt_after_a_full_refund(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    booking = await _seed_booking(
        db_session, batch, seat_count=1, total_inr=3000, status=BookingStatus.REFUNDED.value
    )
    payment = Payment(
        booking_id=booking.id,
        provider="offline_cash",
        provider_order_id="offline_receipt_1",
        amount_paise=300000,
        status="CAPTURED",
        # 20:00 UTC is already the next day in India.
        captured_at=datetime(2026, 1, 10, 20, 0, tzinfo=UTC),
    )
    db_session.add(payment)
    await db_session.flush()
    db_session.add(
        Refund(
            booking_id=booking.id,
            payment_id=payment.id,
            provider_refund_id="offline_receipt_refund",
            amount_paise=300000,
            status="PROCESSED",
            processed_at=datetime(2026, 1, 12, 8, 0, tzinfo=UTC),
        )
    )
    await db_session.commit()

    rendered: list[str] = []

    class FakeHTML:
        def __init__(self, string: str) -> None:
            rendered.append(string)

        def write_pdf(self) -> bytes:
            return b"%PDF-1.4 fake"

    with patch("weasyprint.HTML", FakeHTML):
        res = await client.get(
            f"/api/admin/bookings/{booking.id}/receipt.pdf", headers=ops_headers
        )
    assert res.status_code == 200
    balance_row = rendered[0].split("<td>Balance</td>")[1].split("</tr>")[0]
    assert "₹0.00" in balance_row
    assert "11 Jan 2026" in rendered[0]


@pytest.mark.asyncio
async def test_payments_view_is_hidden_from_other_leaders(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    _, leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    booking = await _seed_booking(db_session, batch, seat_count=1, total_inr=3000)
    res = await client.get(
        f"/api/admin/bookings/{booking.id}/payments", headers=leader_headers
    )
    assert res.status_code == 404
