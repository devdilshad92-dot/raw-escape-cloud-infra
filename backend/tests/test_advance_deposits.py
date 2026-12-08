"""Advance deposits: batch rules, checkout payment split, payment orders, and balance recording."""

import json
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.integrations.razorpay.client import get_razorpay_gateway
from app.main import app
from app.models import AdminRoleSlug, AuditLog, Batch, Booking, BookingStatus, Payment
from app.services.pricing import advance_total_for, payment_split
from tests.test_payments import (
    FakeRazorpayGateway,
    _sign_webhook,
    razorpay_secrets,  # noqa: F401 - pytest fixture
)
from tests.test_promo_codes import (
    BOOKINGS_URL,
    QUOTE_URL,
    _auth_headers,
    _batch,
    _booking_payload,
    _promo,
)

BATCHES_URL = "/api/admin/batches"


async def _deposit_batch(db: AsyncSession, *, price: int = 6000, advance: int = 1500, **kw: Any):
    batch = await _batch(db, price=price, **kw)
    batch.advance_amount_inr = advance
    await db.commit()
    await db.refresh(batch)
    return batch


# ---------------------------------------------------------------- pure rules


def test_advance_total_requires_a_deposit_below_the_total() -> None:
    assert advance_total_for(None, 2, 12000) is None
    assert advance_total_for(1500, 2, 12000) == 3000
    # Discounts can push the total to or below the deposit: then only full payment remains.
    assert advance_total_for(1500, 2, 3000) is None
    assert advance_total_for(1500, 2, 2999) is None


def test_payment_split() -> None:
    assert payment_split("FULL", advance_amount_inr=1500, seat_count=2, total_inr=12000) == (
        12000,
        0,
    )
    assert payment_split("ADVANCE", advance_amount_inr=1500, seat_count=2, total_inr=12000) == (
        3000,
        9000,
    )


# ---------------------------------------------------------------- database constraint


@pytest.mark.asyncio
async def test_database_rejects_deposit_not_below_price(db_session: AsyncSession) -> None:
    batch = await _batch(db_session, price=2000)
    batch.advance_amount_inr = 2000
    with pytest.raises(IntegrityError):
        await db_session.commit()


# ---------------------------------------------------------------- quotes and reservations


@pytest.mark.asyncio
async def test_quote_and_public_batch_expose_the_deposit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _deposit_batch(db_session)

    quote = (await client.post(QUOTE_URL, json={"batchId": str(batch.id), "seatCount": 3})).json()
    assert quote["advanceAmountInr"] == 1500
    assert quote["advanceTotalInr"] == 4500
    assert quote["balanceAfterAdvanceInr"] == 13500

    detail = (await client.get("/api/public/trips/netravathi-peak")).json()
    assert detail["batches"][0]["advanceAmountInr"] == 1500


@pytest.mark.asyncio
async def test_quote_without_deposit_reports_none(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session)
    quote = (await client.post(QUOTE_URL, json={"batchId": str(batch.id), "seatCount": 1})).json()
    assert quote["advanceAmountInr"] is None
    assert quote["advanceTotalInr"] is None
    assert quote["balanceAfterAdvanceInr"] is None


@pytest.mark.asyncio
async def test_advance_reservation_splits_the_discounted_total(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _deposit_batch(db_session, group_min=2, group_percent=10)
    await _promo(db_session, discount_type="FLAT", discount_value=800)

    res = await client.post(
        BOOKINGS_URL,
        json=_booking_payload(batch, paymentOption="ADVANCE", promoCode="MONSOON10"),
    )

    assert res.status_code == 201, res.text
    body = res.json()
    # 12,000 - 1,200 group - 800 promo = 10,000; deposit 2 × 1,500 = 3,000.
    assert body["totalAmountInr"] == 10000
    assert body["paymentOption"] == "ADVANCE"
    assert body["upfrontAmountInr"] == 3000
    assert body["upfrontFormatted"] == "₹3,000"
    assert body["balanceDueInr"] == 7000


@pytest.mark.asyncio
async def test_full_payment_is_the_default(client: AsyncClient, db_session: AsyncSession) -> None:
    batch = await _deposit_batch(db_session)
    body = (await client.post(BOOKINGS_URL, json=_booking_payload(batch))).json()
    assert body["paymentOption"] == "FULL"
    assert body["upfrontAmountInr"] == body["totalAmountInr"] == 12000
    assert body["balanceDueInr"] == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("advance", [None, 5000])
async def test_advance_is_refused_when_not_offered_or_not_below_total(
    client: AsyncClient, db_session: AsyncSession, advance: int | None
) -> None:
    # A 5,000 deposit on a 6,000 seat with a 20% group discount: 2 × 5,000 ≥ 9,600.
    batch = await _batch(db_session, price=6000, group_min=2, group_percent=20)
    batch.advance_amount_inr = advance
    await db_session.commit()

    res = await client.post(BOOKINGS_URL, json=_booking_payload(batch, paymentOption="ADVANCE"))

    assert res.status_code == 422
    assert res.json()["error"]["code"] == "advance_not_available"
    await db_session.refresh(batch)
    assert batch.reserved_seats == 0


@pytest.mark.asyncio
async def test_idempotent_replay_must_match_payment_option(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _deposit_batch(db_session)
    headers = {"Idempotency-Key": "deposit-key-0001"}
    first = await client.post(
        BOOKINGS_URL, json=_booking_payload(batch, paymentOption="ADVANCE"), headers=headers
    )
    assert first.status_code == 201

    replay = await client.post(
        BOOKINGS_URL, json=_booking_payload(batch, paymentOption="ADVANCE"), headers=headers
    )
    assert replay.status_code == 200
    assert replay.json()["id"] == first.json()["id"]

    changed = await client.post(BOOKINGS_URL, json=_booking_payload(batch), headers=headers)
    assert changed.status_code == 409


# ---------------------------------------------------------------- payment order and capture


@pytest.mark.asyncio
@pytest.mark.usefixtures("razorpay_secrets")
async def test_payment_order_charges_only_the_deposit_and_capture_keeps_balance(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    gateway = FakeRazorpayGateway()
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway
    batch = await _deposit_batch(db_session)
    reservation = (
        await client.post(BOOKINGS_URL, json=_booking_payload(batch, paymentOption="ADVANCE"))
    ).json()

    order = await client.post(
        "/api/public/payments/order",
        params={"token": reservation["lookupToken"]},
        json={"bookingReference": reservation["publicReference"]},
    )
    assert order.status_code == 201
    assert order.json()["amountPaise"] == 300000

    raw = json.dumps(
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_dep_1",
                        "order_id": order.json()["orderId"],
                        "amount": 300000,
                        "currency": "INR",
                    }
                }
            },
        }
    ).encode()
    hook = await client.post(
        "/api/webhooks/razorpay",
        content=raw,
        headers={
            "X-Razorpay-Signature": _sign_webhook(raw, get_settings().razorpay_webhook_secret),
            "X-Razorpay-Event-Id": "evt_dep_1",
            "Content-Type": "application/json",
        },
    )
    assert hook.status_code == 200, hook.text

    booking = (await db_session.execute(select(Booking))).scalar_one()
    await db_session.refresh(booking)
    assert booking.status == BookingStatus.CONFIRMED.value
    assert booking.balance_due_inr == 9000


# ---------------------------------------------------------------- admin


@pytest.mark.asyncio
async def test_admin_batch_deposit_validation(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    batch = await _batch(db_session, price=4000)
    base = {
        "tripId": str(batch.trip_id),
        "batchCode": "NEW-01",
        "startDate": batch.start_date.isoformat(),
        "endDate": batch.end_date.isoformat(),
        "priceInr": 4000,
        "totalSeats": 10,
    }

    bad = await client.post(BATCHES_URL, json={**base, "advanceAmountInr": 4000}, headers=headers)
    assert bad.status_code == 422

    created = await client.post(
        BATCHES_URL, json={**base, "advanceAmountInr": 1000}, headers=headers
    )
    assert created.status_code == 201, created.text
    assert created.json()["advanceAmountInr"] == 1000
    batch_id = created.json()["id"]

    # Lowering the price to the deposit would break the merged rule.
    clash = await client.patch(
        f"{BATCHES_URL}/{batch_id}", json={"priceInr": 1000}, headers=headers
    )
    assert clash.status_code == 409

    cleared = await client.patch(
        f"{BATCHES_URL}/{batch_id}", json={"advanceAmountInr": None}, headers=headers
    )
    assert cleared.status_code == 200
    assert cleared.json()["advanceAmountInr"] is None


async def _confirmed_advance_booking(client: AsyncClient, db: AsyncSession) -> Booking:
    batch = await _deposit_batch(db)
    await client.post(BOOKINGS_URL, json=_booking_payload(batch, paymentOption="ADVANCE"))
    booking = (await db.execute(select(Booking))).scalar_one()
    booking.status = BookingStatus.CONFIRMED.value
    await db.commit()
    return booking


@pytest.mark.asyncio
async def test_admin_records_balance_as_a_separate_payment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.FINANCE_MANAGER)
    booking = await _confirmed_advance_booking(client, db_session)
    url = f"/api/admin/bookings/{booking.id}/balance-payment"

    listed = (await client.get("/api/admin/bookings", headers=headers)).json()
    assert listed[0]["paymentOption"] == "ADVANCE"
    assert listed[0]["balanceDueInr"] == 9000

    wrong = await client.post(url, json={"method": "UPI", "amountInr": 5000}, headers=headers)
    assert wrong.status_code == 409

    res = await client.post(
        url,
        json={"method": "UPI", "amountInr": 9000, "reference": " UPI-123 "},
        headers=headers,
    )
    assert res.status_code == 200, res.text
    assert res.json()["balanceDueInr"] == 0
    assert res.json()["balancePaidAt"] is not None

    payment = (await db_session.execute(select(Payment))).scalar_one()
    assert payment.provider == "offline_upi"
    assert payment.status == "CAPTURED"
    assert payment.amount_paise == 900000

    audit = (
        await db_session.execute(
            select(AuditLog).where(AuditLog.action == "booking.balance_recorded")
        )
    ).scalar_one()
    assert audit.details["reference"] == "UPI-123"

    again = await client.post(url, json={"method": "CASH", "amountInr": 9000}, headers=headers)
    assert again.status_code == 409


@pytest.mark.asyncio
async def test_balance_recording_requires_confirmed_booking_and_role(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _deposit_batch(db_session)
    await client.post(BOOKINGS_URL, json=_booking_payload(batch, paymentOption="ADVANCE"))
    booking = (await db_session.execute(select(Booking))).scalar_one()
    url = f"/api/admin/bookings/{booking.id}/balance-payment"
    body = {"method": "CASH", "amountInr": 9000}

    content = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    assert (await client.post(url, json=body, headers=content)).status_code == 403

    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    unconfirmed = await client.post(url, json=body, headers=ops)
    assert unconfirmed.status_code == 409
    assert "confirmed" in unconfirmed.json()["error"]["message"]
    assert isinstance(batch, Batch)
