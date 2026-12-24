"""Tests for per-traveller split payment shares, collections, idempotency, and guards."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    AdminRoleSlug,
    Batch,
    Booking,
    BookingShare,
    BookingSource,
    BookingStatus,
    Payment,
    PaymentAllocation,
    PaymentOption,
    PaymentPurpose,
    Traveler,
    Trip,
)
from tests.test_promo_codes import _auth_headers


async def _seed_group_booking(
    db: AsyncSession,
    *,
    seat_count: int = 5,
    total_amount_inr: int = 15003,
    balance_due_inr: int = 10003,
    traveler_names: list[str] | None = None,
    lead_email: str = "group.lead@example.edu",
    lead_phone: str = "+919876543210",
) -> tuple[Trip, Batch, Booking]:
    suffix = uuid.uuid4().hex[:8]
    trip = Trip(
        slug=f"split-trek-{suffix}",
        title="Split Payment Peak",
        location_summary="Coorg",
        duration_label="2D/1N",
        difficulty="Moderate",
        base_price_inr=3000,
        cover_image_url="https://example.com/split.jpg",
        cover_image_alt="Split Trek",
        packages=[],
        gear_items=[],
        is_published=True,
    )
    db.add(trip)
    await db.flush()

    batch = Batch(
        trip_id=trip.id,
        batch_code=f"SPL-{suffix.upper()}",
        start_date=date.today() + timedelta(days=20),
        end_date=date.today() + timedelta(days=22),
        price_inr=3000,
        total_seats=max(seat_count, 20),
        booked_seats=seat_count,
        status="OPEN",
        is_published=True,
    )
    db.add(batch)
    await db.flush()

    upfront = total_amount_inr - balance_due_inr
    booking = Booking(
        public_reference=f"RE-{suffix.upper()}",
        batch_id=batch.id,
        status=BookingStatus.CONFIRMED.value,
        booking_source=BookingSource.WHATSAPP.value,
        seat_count=seat_count,
        unit_price_inr=total_amount_inr // seat_count,
        subtotal_inr=total_amount_inr,
        total_amount_inr=total_amount_inr,
        payment_option=PaymentOption.ADVANCE.value,
        upfront_amount_inr=upfront,
        balance_due_inr=balance_due_inr,
        lead_name="College Coordinator",
        lead_email=lead_email,
        lead_phone=lead_phone,
        confirmed_at=datetime.now(UTC),
    )
    db.add(booking)
    await db.flush()

    if upfront > 0:
        db.add(
            Payment(
                booking_id=booking.id,
                provider="offline_bank_transfer",
                provider_order_id=f"offline_{uuid.uuid4().hex}",
                amount_paise=upfront * 100,
                currency="INR",
                status="CAPTURED",
                captured_at=datetime.now(UTC),
                purpose=PaymentPurpose.BOOKING.value,
            )
        )

    names = traveler_names if traveler_names is not None else ["Anu", "Bala", "Ciju"]
    for idx, name in enumerate(names):
        db.add(
            Traveler(
                booking_id=booking.id,
                position=idx,
                full_name=name,
            )
        )

    await db.commit()
    await db.refresh(booking)
    return trip, batch, booking


@pytest.mark.asyncio
async def test_start_split_distribution_labels_permissions_and_privacy(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    lead_email = "secret.college@example.edu"
    lead_phone = "+919900112233"
    _, _, booking = await _seed_group_booking(
        db_session,
        seat_count=5,
        total_amount_inr=15003,
        balance_due_inr=10003,
        traveler_names=["Anu", "Bala", "Ciju"],
        lead_email=lead_email,
        lead_phone=lead_phone,
    )
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    content_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)

    # Content manager is refused.
    res_forbidden = await client.post(
        f"/api/admin/bookings/{booking.id}/split", headers=content_headers
    )
    assert res_forbidden.status_code == 403

    # Ops starts split.
    res = await client.post(f"/api/admin/bookings/{booking.id}/split", headers=ops_headers)
    assert res.status_code == 201
    assert res.headers.get("cache-control") == "no-store"
    body = res.json()

    assert body["active"] is True
    assert body["splitRound"] == 1
    assert body["totalAmountInr"] == 10003
    assert body["totalPaidInr"] == 0
    assert body["totalDueInr"] == 10003
    assert body["bookingBalanceDueInr"] == 10003
    assert body["closedRounds"] == 0

    shares = body["shares"]
    assert [s["amountInr"] for s in shares] == [2001, 2001, 2001, 2000, 2000]
    assert [s["label"] for s in shares] == ["Anu", "Bala", "Ciju", "Seat 4", "Seat 5"]

    # Never exposes lead phone/email in summary.
    raw = res.text
    assert lead_email not in raw
    assert lead_phone not in raw

    # Second start refused.
    res_dup = await client.post(f"/api/admin/bookings/{booking.id}/split", headers=ops_headers)
    assert res_dup.status_code == 409


@pytest.mark.asyncio
async def test_explicit_allocations_and_over_allocation(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, _, booking = await _seed_group_booking(
        db_session, seat_count=5, total_amount_inr=15003, balance_due_inr=10003
    )
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)

    started = (
        await client.post(f"/api/admin/bookings/{booking.id}/split", headers=ops_headers)
    ).json()
    s1, s2 = started["shares"][0], started["shares"][1]

    # Over-allocation rejected; nothing written.
    res_over = await client.post(
        f"/api/admin/bookings/{booking.id}/split/collections",
        headers={**ops_headers, "Idempotency-Key": f"over-{uuid.uuid4().hex[:12]}"},
        json={
            "method": "BANK_TRANSFER",
            "payerLabel": "Company X",
            "allocations": [{"shareId": s1["id"], "amountInr": s1["dueInr"] + 1}],
        },
    )
    assert res_over.status_code == 409
    assert s1["label"] in res_over.json()["error"]["message"]
    assert (
        await db_session.scalar(
            select(func.count(PaymentAllocation.id)).where(
                PaymentAllocation.share_id == uuid.UUID(s1["id"])
            )
        )
        == 0
    )

    # Valid explicit collection for two shares.
    key = f"coll-{uuid.uuid4().hex[:12]}"
    res = await client.post(
        f"/api/admin/bookings/{booking.id}/split/collections",
        headers={**ops_headers, "Idempotency-Key": key},
        json={
            "method": "BANK_TRANSFER",
            "payerLabel": "Company X",
            "reference": "UTR-123",
            "allocations": [
                {"shareId": s1["id"], "amountInr": s1["dueInr"]},
                {"shareId": s2["id"], "amountInr": s2["dueInr"]},
            ],
        },
    )
    assert res.status_code == 201
    summary = res.json()
    paid_sum = s1["dueInr"] + s2["dueInr"]
    assert summary["totalPaidInr"] == paid_sum
    assert summary["totalDueInr"] == 10003 - paid_sum
    assert summary["bookingBalanceDueInr"] == 10003 - paid_sum
    assert summary["shares"][0]["allocations"][0]["payerLabel"] == "Company X"

    payment = await db_session.scalar(
        select(Payment).where(
            Payment.booking_id == booking.id,
            Payment.idempotency_key == key,
        )
    )
    assert payment is not None
    assert payment.payer_label == "Company X"
    assert payment.purpose == PaymentPurpose.BALANCE.value
    assert payment.amount_paise == paid_sum * 100
    alloc_count = await db_session.scalar(
        select(func.count(PaymentAllocation.id)).where(PaymentAllocation.payment_id == payment.id)
    )
    assert alloc_count == 2


@pytest.mark.asyncio
async def test_spread_collection_and_exceeding_total(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, _, booking = await _seed_group_booking(
        db_session, seat_count=5, total_amount_inr=15000, balance_due_inr=10000
    )
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    await client.post(f"/api/admin/bookings/{booking.id}/split", headers=ops_headers)

    res = await client.post(
        f"/api/admin/bookings/{booking.id}/split/collections",
        headers={**ops_headers, "Idempotency-Key": f"sprd-{uuid.uuid4().hex[:12]}"},
        json={
            "method": "UPI",
            "payerLabel": "St. Joseph's College",
            "spreadAmountInr": 5000,
        },
    )
    assert res.status_code == 201
    summary = res.json()
    assert [s["paidInr"] for s in summary["shares"]] == [1000, 1000, 1000, 1000, 1000]
    assert summary["totalDueInr"] == 5000
    assert summary["bookingBalanceDueInr"] == 5000

    res_too_much = await client.post(
        f"/api/admin/bookings/{booking.id}/split/collections",
        headers={**ops_headers, "Idempotency-Key": f"sprd-{uuid.uuid4().hex[:12]}"},
        json={
            "method": "UPI",
            "payerLabel": "St. Joseph's College",
            "spreadAmountInr": 5001,
        },
    )
    assert res_too_much.status_code == 409


@pytest.mark.asyncio
async def test_idempotency_replay_conflict_and_missing_header(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, _, booking = await _seed_group_booking(
        db_session, seat_count=5, total_amount_inr=15000, balance_due_inr=10000
    )
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    started = (
        await client.post(f"/api/admin/bookings/{booking.id}/split", headers=ops_headers)
    ).json()
    s1 = started["shares"][0]

    # Missing Idempotency-Key -> 422.
    res_missing = await client.post(
        f"/api/admin/bookings/{booking.id}/split/collections",
        headers=ops_headers,
        json={
            "method": "CASH",
            "payerLabel": "Anu",
            "allocations": [{"shareId": s1["id"], "amountInr": 500}],
        },
    )
    assert res_missing.status_code == 422

    key = f"idem-{uuid.uuid4().hex[:12]}"
    payload = {
        "method": "CASH",
        "payerLabel": "Anu",
        "allocations": [{"shareId": s1["id"], "amountInr": 500}],
    }
    res1 = await client.post(
        f"/api/admin/bookings/{booking.id}/split/collections",
        headers={**ops_headers, "Idempotency-Key": key},
        json=payload,
    )
    assert res1.status_code == 201

    # Replay same key + same body -> 200, still one Payment.
    res2 = await client.post(
        f"/api/admin/bookings/{booking.id}/split/collections",
        headers={**ops_headers, "Idempotency-Key": key},
        json=payload,
    )
    assert res2.status_code == 200
    assert res2.json()["totalPaidInr"] == 500
    count = await db_session.scalar(
        select(func.count(Payment.id)).where(
            Payment.booking_id == booking.id,
            Payment.purpose == PaymentPurpose.BALANCE.value,
        )
    )
    assert count == 1

    # Same key + different body -> 409.
    res_conflict = await client.post(
        f"/api/admin/bookings/{booking.id}/split/collections",
        headers={**ops_headers, "Idempotency-Key": key},
        json={
            "method": "CASH",
            "payerLabel": "Anu",
            "allocations": [{"shareId": s1["id"], "amountInr": 600}],
        },
    )
    assert res_conflict.status_code == 409


@pytest.mark.asyncio
async def test_guards_while_active_and_release_after_end_and_resplit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, batch, booking = await _seed_group_booking(
        db_session, seat_count=5, total_amount_inr=15000, balance_due_inr=10000
    )
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    traveler_id = await db_session.scalar(
        select(Traveler.id).where(Traveler.booking_id == booking.id).limit(1)
    )
    assert traveler_id is not None

    await client.post(f"/api/admin/bookings/{booking.id}/split", headers=ops_headers)

    # Record-payment blocked.
    r1 = await client.post(
        f"/api/admin/bookings/{booking.id}/record-payment",
        headers=ops_headers,
        json={"method": "UPI", "amountInr": 1000},
    )
    assert r1.status_code == 409
    assert r1.json()["error"]["code"] == "split_active"

    # Balance-payment blocked.
    r2 = await client.post(
        f"/api/admin/bookings/{booking.id}/balance-payment",
        headers=ops_headers,
        json={"method": "UPI", "amountInr": 10000},
    )
    assert r2.status_code == 409
    assert r2.json()["error"]["code"] == "split_active"

    # Cancellation preview blocked.
    r3 = await client.post(
        f"/api/admin/bookings/{booking.id}/cancellations/preview",
        headers=ops_headers,
        json={"kind": "CUSTOMER", "travelerIds": [str(traveler_id)]},
    )
    assert r3.status_code == 409
    assert r3.json()["error"]["code"] == "split_active"

    # Cancellation confirm blocked.
    r4 = await client.post(
        f"/api/admin/bookings/{booking.id}/cancellations",
        headers={**ops_headers, "Idempotency-Key": f"cxl-{uuid.uuid4().hex[:12]}"},
        json={
            "kind": "CUSTOMER",
            "travelerIds": [str(traveler_id)],
            "reason": "Testing guard",
            "expectedTotalInr": 15000,
            "expectedRefundablePaise": 0,
        },
    )
    assert r4.status_code == 409
    assert r4.json()["error"]["code"] == "split_active"

    # Move preview blocked.
    r5 = await client.post(
        f"/api/admin/bookings/{booking.id}/moves/preview",
        headers=ops_headers,
        json={"targetBatchId": str(batch.id), "travelerIds": [str(traveler_id)]},
    )
    assert r5.status_code == 409
    assert r5.json()["error"]["code"] == "split_active"

    # End split releases guards.
    res_end = await client.post(f"/api/admin/bookings/{booking.id}/split/end", headers=ops_headers)
    assert res_end.status_code == 200
    assert res_end.json()["active"] is False
    assert res_end.json()["closedRounds"] == 1

    # Old record-payment works again.
    res_pay = await client.post(
        f"/api/admin/bookings/{booking.id}/record-payment",
        headers=ops_headers,
        json={"method": "UPI", "amountInr": 2500},
    )
    assert res_pay.status_code == 200
    assert res_pay.json()["balanceDueInr"] == 7500

    # Re-split creates round 2 summing to the new balance.
    res_resplit = await client.post(f"/api/admin/bookings/{booking.id}/split", headers=ops_headers)
    assert res_resplit.status_code == 201
    round2 = res_resplit.json()
    assert round2["active"] is True
    assert round2["splitRound"] == 2
    assert round2["closedRounds"] == 1
    assert round2["totalAmountInr"] == 7500
    assert sum(s["amountInr"] for s in round2["shares"]) == 7500


@pytest.mark.asyncio
async def test_share_from_another_booking_rejected(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, _, booking_a = await _seed_group_booking(
        db_session, seat_count=2, total_amount_inr=6000, balance_due_inr=4000
    )
    _, _, booking_b = await _seed_group_booking(
        db_session, seat_count=2, total_amount_inr=6000, balance_due_inr=4000
    )
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)

    await client.post(f"/api/admin/bookings/{booking_a.id}/split", headers=ops_headers)
    split_b = (
        await client.post(f"/api/admin/bookings/{booking_b.id}/split", headers=ops_headers)
    ).json()
    other_share_id = split_b["shares"][0]["id"]

    res = await client.post(
        f"/api/admin/bookings/{booking_a.id}/split/collections",
        headers={**ops_headers, "Idempotency-Key": f"xblk-{uuid.uuid4().hex[:12]}"},
        json={
            "method": "UPI",
            "payerLabel": "Mismatch Payer",
            "allocations": [{"shareId": other_share_id, "amountInr": 500}],
        },
    )
    assert res.status_code in (404, 409)
    share_a_paid = await db_session.scalar(
        select(func.sum(BookingShare.paid_inr)).where(BookingShare.booking_id == booking_a.id)
    )
    assert share_a_paid == 0
    balance_payments = await db_session.scalar(
        select(func.count(Payment.id)).where(
            Payment.booking_id == booking_a.id,
            Payment.purpose == PaymentPurpose.BALANCE.value,
        )
    )
    assert balance_payments == 0


@pytest.mark.asyncio
async def test_collection_refused_on_cancelled_booking_and_credit_guarded(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, _, booking = await _seed_group_booking(
        db_session, seat_count=2, total_amount_inr=6000, balance_due_inr=4000
    )
    booking_id = booking.id
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    split = (
        await client.post(f"/api/admin/bookings/{booking_id}/split", headers=ops_headers)
    ).json()
    share_id = split["shares"][0]["id"]

    from app.services.split_payments import has_active_split

    assert await has_active_split(db_session, booking_id)
    redeem = await client.post(
        f"/api/admin/bookings/{booking_id}/travel-credits/redeem",
        headers={**ops_headers, "Idempotency-Key": f"cr-{uuid.uuid4().hex[:12]}"},
        json={"creditId": str(uuid.uuid4()), "amountInr": 100},
    )
    assert redeem.status_code == 409, redeem.text
    assert redeem.json()["error"]["code"] == "split_active"

    row = await db_session.get(Booking, booking_id, populate_existing=True)
    assert row is not None
    row.status = BookingStatus.CANCELLED.value
    await db_session.commit()
    res = await client.post(
        f"/api/admin/bookings/{booking_id}/split/collections",
        headers={**ops_headers, "Idempotency-Key": f"cx-{uuid.uuid4().hex[:12]}"},
        json={
            "method": "CASH",
            "payerLabel": "Late Payer",
            "allocations": [{"shareId": share_id, "amountInr": 100}],
        },
    )
    assert res.status_code == 409
    paid = await db_session.scalar(
        select(func.sum(BookingShare.paid_inr)).where(BookingShare.booking_id == booking_id)
    )
    assert paid == 0


@pytest.fixture
def _webhook_secret(monkeypatch: pytest.MonkeyPatch):
    from app.core.config import get_settings

    monkeypatch.setenv("RAZORPAY_KEY_SECRET", "rzp_test_secret_split")
    monkeypatch.setenv("RAZORPAY_WEBHOOK_SECRET", "rzp_webhook_secret_split")
    get_settings.cache_clear()
    yield "rzp_webhook_secret_split"
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_delayed_online_balance_capture_is_spread_across_the_split(
    client: AsyncClient, db_session: AsyncSession, _webhook_secret: str
) -> None:
    import hashlib
    import hmac
    import json

    _, _, booking = await _seed_group_booking(
        db_session, seat_count=2, total_amount_inr=6000, balance_due_inr=4000
    )
    booking_id = booking.id
    order_id = f"order_split_{uuid.uuid4().hex[:10]}"
    db_session.add(
        Payment(
            booking_id=booking_id,
            provider="razorpay",
            provider_order_id=order_id,
            amount_paise=400000,
            currency="INR",
            status="CREATED",
            purpose=PaymentPurpose.BALANCE.value,
        )
    )
    await db_session.commit()
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    split = await client.post(f"/api/admin/bookings/{booking_id}/split", headers=ops_headers)
    assert split.status_code == 201, split.text

    body = json.dumps(
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_split_late",
                        "order_id": order_id,
                        "amount": 400000,
                        "currency": "INR",
                    }
                }
            },
        }
    ).encode("utf-8")
    sig = hmac.new(_webhook_secret.encode(), body, hashlib.sha256).hexdigest()
    wh = await client.post(
        "/api/webhooks/razorpay",
        content=body,
        headers={"X-Razorpay-Signature": sig, "X-Razorpay-Event-Id": "evt_split_late"},
    )
    assert wh.status_code == 200, wh.text

    row = await db_session.get(Booking, booking_id, populate_existing=True)
    assert row is not None and row.balance_due_inr == 0
    shares = (
        (
            await db_session.execute(
                select(BookingShare)
                .where(BookingShare.booking_id == booking_id)
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .all()
    )
    assert sorted(s.paid_inr for s in shares) == [2000, 2000]
    allocated = await db_session.scalar(
        select(func.sum(PaymentAllocation.amount_inr))
        .join(Payment, Payment.id == PaymentAllocation.payment_id)
        .where(Payment.provider_order_id == order_id)
    )
    assert allocated == 4000


@pytest.mark.asyncio
async def test_replay_must_match_exactly_and_works_after_cancellation(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, _, booking = await _seed_group_booking(
        db_session, seat_count=2, total_amount_inr=6000, balance_due_inr=4000
    )
    booking_id = booking.id
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    split = (
        await client.post(f"/api/admin/bookings/{booking_id}/split", headers=ops_headers)
    ).json()
    share_id = split["shares"][0]["id"]
    key = f"rp-{uuid.uuid4().hex[:12]}"
    url = f"/api/admin/bookings/{booking_id}/split/collections"
    body = {
        "method": "UPI",
        "payerLabel": "Company X",
        "allocations": [{"shareId": share_id, "amountInr": 1000}],
    }
    first = await client.post(url, headers={**ops_headers, "Idempotency-Key": key}, json=body)
    assert first.status_code == 201, first.text

    changed_payer = await client.post(
        url, headers={**ops_headers, "Idempotency-Key": key}, json={**body, "payerLabel": "Other"}
    )
    assert changed_payer.status_code == 409
    as_spread = await client.post(
        url,
        headers={**ops_headers, "Idempotency-Key": key},
        json={"method": "UPI", "payerLabel": "Company X", "spreadAmountInr": 1000},
    )
    assert as_spread.status_code == 409

    cancel = await client.patch(
        f"/api/admin/bookings/{booking_id}/status",
        headers=ops_headers,
        json={"status": "CANCELLED", "reason": "Group called off"},
    )
    assert cancel.status_code == 409
    assert cancel.json()["error"]["code"] == "split_active"

    row = await db_session.get(Booking, booking_id, populate_existing=True)
    assert row is not None
    row.status = BookingStatus.CANCELLED.value
    await db_session.commit()
    replay = await client.post(url, headers={**ops_headers, "Idempotency-Key": key}, json=body)
    assert replay.status_code == 200, replay.text
    count = await db_session.scalar(
        select(func.count(Payment.id)).where(
            Payment.booking_id == booking_id, Payment.idempotency_key == key
        )
    )
    assert count == 1


@pytest.mark.asyncio
async def test_start_split_waits_for_an_authorized_payment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, _, booking = await _seed_group_booking(
        db_session, seat_count=2, total_amount_inr=6000, balance_due_inr=4000
    )
    db_session.add(
        Payment(
            booking_id=booking.id,
            provider="razorpay",
            provider_order_id=f"order_auth_{uuid.uuid4().hex[:10]}",
            amount_paise=400000,
            currency="INR",
            status="AUTHORIZED",
            purpose=PaymentPurpose.BALANCE.value,
        )
    )
    await db_session.commit()
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    res = await client.post(f"/api/admin/bookings/{booking.id}/split", headers=ops_headers)
    assert res.status_code == 409
    assert "still being confirmed" in res.json()["error"]["message"]
