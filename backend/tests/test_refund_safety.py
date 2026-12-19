"""Refunds never pay twice, never vanish, and never drop travellers who are still coming."""

import json
import uuid
from datetime import UTC, datetime
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.integrations.razorpay.client import RefundRejectedError, get_razorpay_gateway
from app.main import app
from app.models import (
    AdminRoleSlug,
    Batch,
    Booking,
    BookingStatus,
    Payment,
    PaymentPurpose,
    Refund,
)
from tests.test_booking_actions import _make_admin, _seed_booking, _seed_trip_and_batch
from tests.test_payments import _sign_webhook, razorpay_secrets  # noqa: F401


class RefundGateway:
    """Records refund calls; `fail_with` makes the next call raise after (maybe) sending."""

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []
        self.fail_with: Exception | None = None

    async def create_refund(self, **kwargs: Any) -> dict[str, Any]:
        self.calls.append(kwargs)
        if self.fail_with is not None:
            error, self.fail_with = self.fail_with, None
            raise error
        sent = {c["idempotency_key"] for c in self.calls}
        return {"id": f"rfnd_{sorted(sent).index(kwargs['idempotency_key'])}_{len(sent)}"}


@pytest.fixture
def gateway() -> RefundGateway:
    fake = RefundGateway()
    app.dependency_overrides[get_razorpay_gateway] = lambda: fake
    return fake


async def _online_booking(
    db: AsyncSession, *, seats: int = 3, total: int = 9000, paid: int = 9000
) -> tuple[Batch, Booking, Payment]:
    _trip, batch = await _seed_trip_and_batch(db, total_seats=seats)
    booking = await _seed_booking(
        db, batch, seat_count=seats, total_inr=total, balance_due_inr=total - paid
    )
    payment = Payment(
        booking_id=booking.id,
        provider="razorpay",
        provider_order_id=f"order_{uuid.uuid4().hex}",
        provider_payment_id=f"pay_{uuid.uuid4().hex}",
        amount_paise=paid * 100,
        status="CAPTURED",
        purpose=PaymentPurpose.BOOKING.value,
        captured_at=datetime.now(UTC),
    )
    db.add(payment)
    await db.commit()
    return batch, booking, payment


async def _refund_webhook(
    client: AsyncClient, secret: str, event: str, entity: dict[str, Any]
) -> None:
    raw = json.dumps({"event": event, "payload": {"refund": {"entity": entity}}}).encode()
    res = await client.post(
        "/api/webhooks/razorpay",
        content=raw,
        headers={
            "X-Razorpay-Signature": _sign_webhook(raw, secret),
            "X-Razorpay-Event-Id": uuid.uuid4().hex,
        },
    )
    assert res.status_code == 200, res.text


async def _refunds(db: AsyncSession, booking: Booking) -> list[Refund]:
    rows = await db.execute(
        select(Refund)
        .where(Refund.booking_id == booking.id)
        .order_by(Refund.created_at)
        .execution_options(populate_existing=True)
    )
    return list(rows.scalars())


@pytest.mark.asyncio
async def test_repeated_online_refund_pays_once(
    client: AsyncClient, db_session: AsyncSession, gateway: RefundGateway
) -> None:
    _batch, booking, _payment = await _online_booking(db_session)
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    url = f"/api/admin/bookings/{booking.id}/refund"
    body = {"amountPaise": 100000, "reason": "Goodwill"}

    assert (await client.post(url, headers=finance, json=body)).status_code == 422

    headers = {**finance, "Idempotency-Key": "same-click-0001"}
    first = await client.post(url, headers=headers, json=body)
    second = await client.post(url, headers=headers, json=body)
    assert first.status_code == second.status_code == 202, first.text
    assert first.json()["id"] == second.json()["id"]
    assert len(gateway.calls) == 1
    assert len(await _refunds(db_session, booking)) == 1

    changed = await client.post(url, headers=headers, json={**body, "amountPaise": 200000})
    assert changed.status_code == 409


@pytest.mark.asyncio
async def test_lost_gateway_reply_keeps_the_record_and_retries_safely(
    client: AsyncClient,
    db_session: AsyncSession,
    gateway: RefundGateway,
    razorpay_secrets: dict[str, str],  # noqa: F811
) -> None:
    _batch, booking, payment = await _online_booking(db_session)
    admin, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    url = f"/api/admin/bookings/{booking.id}/refund"
    headers = {**finance, "Idempotency-Key": "lost-reply-0001"}
    body = {"amountPaise": 100000, "reason": "Goodwill"}

    gateway.fail_with = AppError("No answer", status_code=502, code="refund_unconfirmed")
    assert (await client.post(url, headers=headers, json=body)).status_code == 502
    (row,) = await _refunds(db_session, booking)
    assert (row.status, row.provider_refund_id) == ("PENDING", None)
    assert (row.requested_by_admin_id, row.reason) == (admin.id, "Goodwill")

    # Retrying the saved refund reuses the same provider key, so Razorpay cannot pay twice.
    retry = await client.post(
        f"/api/admin/bookings/{booking.id}/refunds/{row.id}/retry", headers=finance
    )
    assert retry.status_code == 202, retry.text
    assert len({c["idempotency_key"] for c in gateway.calls}) == 1
    assert len({c["receipt"] for c in gateway.calls}) == 1
    (row,) = await _refunds(db_session, booking)
    assert row.provider_refund_id is not None

    # The webhook may arrive before our own reply: it finds the row by the id in its notes.
    gateway.fail_with = AppError("No answer", status_code=502, code="refund_unconfirmed")
    await client.post(
        url, headers={**finance, "Idempotency-Key": "lost-reply-0002"}, json=body
    )
    lost = next(r for r in await _refunds(db_session, booking) if r.provider_refund_id is None)
    await _refund_webhook(
        client,
        razorpay_secrets["webhook_secret"],
        "refund.processed",
        {
            "id": "rfnd_from_webhook",
            "payment_id": payment.provider_payment_id,
            "amount": 100000,
            "notes": {"refund_id": str(lost.id)},
        },
    )
    rows = await _refunds(db_session, booking)
    assert len(rows) == 2
    matched = next(r for r in rows if r.provider_refund_id == "rfnd_from_webhook")
    assert (matched.id, matched.status) == (lost.id, "PROCESSED")


@pytest.mark.asyncio
async def test_rejected_refund_is_kept_as_failed_and_frees_the_amount(
    client: AsyncClient, db_session: AsyncSession, gateway: RefundGateway
) -> None:
    _batch, booking, _payment = await _online_booking(db_session)
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    url = f"/api/admin/bookings/{booking.id}/refund"
    gateway.fail_with = RefundRejectedError()
    failed = await client.post(
        url, headers={**finance, "Idempotency-Key": "rejected-0001"}, json={"reason": "Full"}
    )
    assert failed.status_code == 502
    assert failed.json()["error"]["code"] == "refund_rejected"
    (row,) = await _refunds(db_session, booking)
    assert row.status == "FAILED"
    await db_session.refresh(booking)
    assert booking.status == BookingStatus.CONFIRMED.value

    again = await client.post(
        url, headers={**finance, "Idempotency-Key": "rejected-0002"}, json={"reason": "Full"}
    )
    assert again.status_code == 202


@pytest.mark.asyncio
async def test_pending_partial_refund_keeps_the_group_travelling(
    client: AsyncClient,
    db_session: AsyncSession,
    gateway: RefundGateway,
    razorpay_secrets: dict[str, str],  # noqa: F811
) -> None:
    batch, booking, payment = await _online_booking(db_session, total=9000, paid=6000)
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    res = await client.post(
        f"/api/admin/bookings/{booking.id}/refund",
        headers={**finance, "Idempotency-Key": "partial-00001"},
        json={"amountPaise": 100000, "reason": "Goodwill"},
    )
    assert res.status_code == 202
    await db_session.refresh(booking)
    assert booking.status == BookingStatus.CONFIRMED.value
    alerts = (await client.get("/api/admin/attention", headers=finance)).json()
    assert any(a["key"] == "refunds_pending" and a["count"] == 1 for a in alerts)
    paid = await client.post(
        f"/api/admin/bookings/{booking.id}/record-payment",
        headers=ops,
        json={"amountInr": 1000, "method": "CASH"},
    )
    assert paid.status_code in {200, 201}, paid.text

    (row,) = await _refunds(db_session, booking)
    await _refund_webhook(
        client,
        razorpay_secrets["webhook_secret"],
        "refund.processed",
        {"id": row.provider_refund_id, "payment_id": payment.provider_payment_id},
    )
    await db_session.refresh(booking)
    await db_session.refresh(batch)
    assert booking.status == BookingStatus.PARTIALLY_REFUNDED.value
    assert batch.booked_seats == 3


@pytest.mark.asyncio
@pytest.mark.parametrize("online", [True, False])
async def test_refunding_everything_can_keep_the_seats(
    client: AsyncClient,
    db_session: AsyncSession,
    gateway: RefundGateway,
    razorpay_secrets: dict[str, str],  # noqa: F811
    online: bool,
) -> None:
    batch, booking, payment = await _online_booking(db_session, total=9000, paid=3000)
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    headers = {**finance, "Idempotency-Key": "keep-seats-001"}
    if online:
        res = await client.post(
            f"/api/admin/bookings/{booking.id}/refund",
            headers=headers,
            json={"reason": "Deposit back, still coming", "keepSeats": True},
        )
        assert res.status_code == 202, res.text
        (row,) = await _refunds(db_session, booking)
        await _refund_webhook(
            client,
            razorpay_secrets["webhook_secret"],
            "refund.processed",
            {"id": row.provider_refund_id, "payment_id": payment.provider_payment_id},
        )
    else:
        res = await client.post(
            f"/api/admin/bookings/{booking.id}/offline-refund",
            headers=headers,
            json={
                "amountInr": 3000,
                "method": "CASH",
                "reason": "Deposit back, still coming",
                "keepSeats": True,
            },
        )
        assert res.status_code == 200, res.text
    await db_session.refresh(booking)
    await db_session.refresh(batch)
    assert booking.status == BookingStatus.PARTIALLY_REFUNDED.value
    assert batch.booked_seats == 3


@pytest.mark.asyncio
async def test_online_payment_can_be_refunded_offline_but_not_twice(
    client: AsyncClient, db_session: AsyncSession, gateway: RefundGateway
) -> None:
    _batch, booking, payment = await _online_booking(db_session)
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    view = await client.get(f"/api/admin/bookings/{booking.id}/payments", headers=finance)
    assert view.json()["offlineRefundablePaise"] == 900000

    res = await client.post(
        f"/api/admin/bookings/{booking.id}/offline-refund",
        headers={**finance, "Idempotency-Key": "upi-back-00001"},
        json={"amountInr": 8000, "method": "UPI", "reference": "UTR123", "reason": "Sent by UPI"},
    )
    assert res.status_code == 200, res.text
    (row,) = await _refunds(db_session, booking)
    assert (row.payment_id, row.method, row.status) == (payment.id, "UPI", "PROCESSED")
    assert gateway.calls == []

    # Razorpay may now return only the ₹1,000 that is left.
    over = await client.post(
        f"/api/admin/bookings/{booking.id}/refund",
        headers={**finance, "Idempotency-Key": "over-online-01"},
        json={"amountPaise": 200000, "reason": "Too much"},
    )
    assert over.status_code == 409


@pytest.mark.asyncio
async def test_gear_payment_can_be_refunded_offline(
    client: AsyncClient, db_session: AsyncSession, gateway: RefundGateway
) -> None:
    _batch, booking, _payment = await _online_booking(db_session)
    gear = Payment(
        booking_id=booking.id,
        provider="razorpay",
        provider_order_id="order_gear",
        provider_payment_id="pay_gear",
        amount_paise=50000,
        status="CAPTURED",
        purpose=PaymentPurpose.ADDONS.value,
        captured_at=datetime.now(UTC),
    )
    db_session.add(gear)
    await db_session.commit()
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    url = f"/api/admin/bookings/{booking.id}/offline-refund"
    body = {"method": "CASH", "reason": "Boots unused", "paymentId": str(gear.id)}
    over = await client.post(
        url,
        headers={**finance, "Idempotency-Key": "gear-cash-0001"},
        json={**body, "amountInr": 501},
    )
    assert over.status_code == 409
    res = await client.post(
        url,
        headers={**finance, "Idempotency-Key": "gear-cash-0002"},
        json={**body, "amountInr": 500},
    )
    assert res.status_code == 200, res.text
    assert res.json()["bookingStatus"] == BookingStatus.CONFIRMED.value
