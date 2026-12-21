"""Tests for private per-traveller split-payment online links and capture handling."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.rate_limit import waitlist_rate_limiter
from app.integrations.razorpay.client import get_razorpay_gateway
from app.main import app
from app.models import (
    AdminRoleSlug,
    Booking,
    BookingShare,
    Payment,
    PaymentAllocation,
)
from tests.test_payments import (
    FakeRazorpayGateway,
    _sign_checkout,
    _sign_webhook,
)
from tests.test_promo_codes import _auth_headers
from tests.test_split_payments import _seed_group_booking


class ShareFakeRazorpayGateway(FakeRazorpayGateway):
    """Tracks created order amounts so fetch_payment reflects the exact share order."""

    def __init__(self, *, capture_status: str = "captured") -> None:
        super().__init__(capture_status=capture_status)
        self.orders: dict[str, dict[str, Any]] = {}
        self.last_order_id: str | None = None

    async def create_order(
        self,
        *,
        amount_paise: int,
        currency: str,
        receipt: str,
        notes: dict[str, str],
    ) -> dict[str, Any]:
        order = await super().create_order(
            amount_paise=amount_paise,
            currency=currency,
            receipt=receipt,
            notes=notes,
        )
        self.orders[order["id"]] = order
        self.last_order_id = order["id"]
        return order

    async def fetch_payment(self, payment_id: str) -> dict[str, Any]:
        oid = self.last_order_id or f"order_test_{self.order_counter}"
        amount = self.orders[oid]["amount"] if oid in self.orders else 0
        return {
            "id": payment_id,
            "order_id": oid,
            "amount": amount,
            "status": self.capture_status,
            "fee": 400,
            "tax": 72,
        }


@pytest.fixture
def share_razorpay_secrets(monkeypatch: pytest.MonkeyPatch) -> dict[str, str]:
    waitlist_rate_limiter.reset()
    monkeypatch.setenv("RAZORPAY_KEY_ID", "rzp_test_share_key")
    monkeypatch.setenv("RAZORPAY_KEY_SECRET", "rzp_test_share_secret")
    monkeypatch.setenv("RAZORPAY_WEBHOOK_SECRET", "rzp_test_share_webhook")
    get_settings.cache_clear()
    yield {
        "key_id": "rzp_test_share_key",
        "key_secret": "rzp_test_share_secret",
        "webhook_secret": "rzp_test_share_webhook",
    }
    app.dependency_overrides.pop(get_razorpay_gateway, None)
    get_settings.cache_clear()


def _extract_token(url: str) -> str:
    return url.split("#t=", 1)[1]


async def _start_split_and_get_shares(
    client: AsyncClient,
    booking_id: uuid.UUID,
    ops_headers: dict[str, str],
) -> list[dict[str, Any]]:
    res = await client.post(f"/api/admin/bookings/{booking_id}/split", headers=ops_headers)
    assert res.status_code == 201, res.text
    return res.json()["shares"]


async def _post_capture_webhook(
    client: AsyncClient,
    *,
    order_id: str,
    payment_id: str,
    amount_paise: int,
    event_id: str,
    secret: str,
) -> Any:
    raw = json.dumps(
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": payment_id,
                        "order_id": order_id,
                        "amount": amount_paise,
                        "currency": "INR",
                        "fee": 500,
                        "tax": 90,
                    }
                }
            },
        }
    ).encode("utf-8")
    return await client.post(
        "/api/webhooks/razorpay",
        content=raw,
        headers={
            "Content-Type": "application/json",
            "X-Razorpay-Signature": _sign_webhook(raw, secret),
            "X-Razorpay-Event-Id": event_id,
        },
    )


@pytest.mark.asyncio
async def test_link_create_resolve_privacy_and_regeneration(
    client: AsyncClient,
    db_session: AsyncSession,
    share_razorpay_secrets: dict[str, str],
) -> None:
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    _trip, _batch, booking = await _seed_group_booking(
        db_session,
        seat_count=3,
        total_amount_inr=9000,
        balance_due_inr=6000,
        lead_email="secret.lead@example.edu",
        lead_phone="+919998887776",
    )
    shares = await _start_split_and_get_shares(client, booking.id, ops_headers)
    share_id = shares[0]["id"]

    link_res = await client.post(
        f"/api/admin/bookings/{booking.id}/split/shares/{share_id}/link",
        headers=ops_headers,
    )
    assert link_res.status_code == 200, link_res.text
    assert link_res.headers["cache-control"] == "no-store"
    token1 = _extract_token(link_res.json()["url"])

    resolve_res = await client.post("/api/public/share-payments/resolve", json={"token": token1})
    assert resolve_res.status_code == 200, resolve_res.text
    assert resolve_res.headers["cache-control"] == "no-store"
    text = resolve_res.text
    assert "secret.lead@example.edu" not in text
    assert "+919998887776" not in text
    assert booking.public_reference not in text
    assert "Bala" not in text
    assert "Ciju" not in text
    body = resolve_res.json()
    assert set(body.keys()) == {
        "tripTitle",
        "batchCode",
        "startDate",
        "endDate",
        "label",
        "amountInr",
        "paidInr",
        "dueInr",
        "linkExpiresAt",
        "hasPendingPayment",
    }
    assert body["label"] == "Anu"
    assert body["dueInr"] == 2000
    assert body["hasPendingPayment"] is False

    # Summary reports linkActive and linkExpiresAt
    summary_res = await client.get(f"/api/admin/bookings/{booking.id}/split", headers=ops_headers)
    assert summary_res.status_code == 200
    assert summary_res.json()["shares"][0]["linkActive"] is True
    assert summary_res.json()["shares"][0]["linkExpiresAt"] is not None

    # Regenerate invalidates the previous token
    link_res2 = await client.post(
        f"/api/admin/bookings/{booking.id}/split/shares/{share_id}/link",
        headers=ops_headers,
    )
    assert link_res2.status_code == 200
    token2 = _extract_token(link_res2.json()["url"])
    assert token2 != token1

    old_res = await client.post("/api/public/share-payments/resolve", json={"token": token1})
    assert old_res.status_code == 404
    new_res = await client.post("/api/public/share-payments/resolve", json={"token": token2})
    assert new_res.status_code == 200


@pytest.mark.asyncio
async def test_order_amount_matches_due_and_reuses_created_order(
    client: AsyncClient,
    db_session: AsyncSession,
    share_razorpay_secrets: dict[str, str],
) -> None:
    gateway = ShareFakeRazorpayGateway()
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    _trip, _batch, booking = await _seed_group_booking(
        db_session, seat_count=2, total_amount_inr=6000, balance_due_inr=4000
    )
    shares = await _start_split_and_get_shares(client, booking.id, ops_headers)
    share_id = shares[0]["id"]

    link_res = await client.post(
        f"/api/admin/bookings/{booking.id}/split/shares/{share_id}/link",
        headers=ops_headers,
    )
    token = _extract_token(link_res.json()["url"])

    o1 = await client.post("/api/public/share-payments/order", json={"token": token})
    assert o1.status_code == 200, o1.text
    assert o1.json()["amountPaise"] == 2000 * 100
    assert booking.public_reference not in o1.text

    o2 = await client.post("/api/public/share-payments/order", json={"token": token})
    assert o2.status_code == 200, o2.text
    assert o2.json()["orderId"] == o1.json()["orderId"]
    assert gateway.order_counter == 1


@pytest.mark.asyncio
async def test_webhook_capture_and_replay_idempotency(
    client: AsyncClient,
    db_session: AsyncSession,
    share_razorpay_secrets: dict[str, str],
) -> None:
    gateway = ShareFakeRazorpayGateway()
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    _trip, _batch, booking = await _seed_group_booking(
        db_session, seat_count=2, total_amount_inr=6000, balance_due_inr=4000
    )
    shares = await _start_split_and_get_shares(client, booking.id, ops_headers)
    share_id = uuid.UUID(shares[0]["id"])

    link_res = await client.post(
        f"/api/admin/bookings/{booking.id}/split/shares/{share_id}/link",
        headers=ops_headers,
    )
    token = _extract_token(link_res.json()["url"])
    order = (await client.post("/api/public/share-payments/order", json={"token": token})).json()

    wh1 = await _post_capture_webhook(
        client,
        order_id=order["orderId"],
        payment_id="pay_wh_1",
        amount_paise=order["amountPaise"],
        event_id="evt_share_1",
        secret=share_razorpay_secrets["webhook_secret"],
    )
    assert wh1.status_code == 200, wh1.text

    # Replay with a brand-new event id must not double-allocate
    wh2 = await _post_capture_webhook(
        client,
        order_id=order["orderId"],
        payment_id="pay_wh_1",
        amount_paise=order["amountPaise"],
        event_id="evt_share_2",
        secret=share_razorpay_secrets["webhook_secret"],
    )
    assert wh2.status_code == 200, wh2.text

    await db_session.refresh(booking)
    share = await db_session.get(BookingShare, share_id)
    assert share is not None
    assert share.paid_inr == share.amount_inr == 2000
    assert booking.balance_due_inr == 2000
    alloc_count = await db_session.scalar(
        select(func.count(PaymentAllocation.id)).where(PaymentAllocation.share_id == share_id)
    )
    assert alloc_count == 1


@pytest.mark.asyncio
async def test_verify_path_captures_and_rejects_bad_signature(
    client: AsyncClient,
    db_session: AsyncSession,
    share_razorpay_secrets: dict[str, str],
) -> None:
    gateway = ShareFakeRazorpayGateway(capture_status="captured")
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    _trip, _batch, booking = await _seed_group_booking(
        db_session, seat_count=2, total_amount_inr=6000, balance_due_inr=4000
    )
    shares = await _start_split_and_get_shares(client, booking.id, ops_headers)
    share_id = uuid.UUID(shares[0]["id"])
    link_res = await client.post(
        f"/api/admin/bookings/{booking.id}/split/shares/{share_id}/link",
        headers=ops_headers,
    )
    token = _extract_token(link_res.json()["url"])
    order = (await client.post("/api/public/share-payments/order", json={"token": token})).json()

    bad = await client.post(
        "/api/public/share-payments/verify",
        json={
            "token": token,
            "razorpayOrderId": order["orderId"],
            "razorpayPaymentId": "pay_verify_1",
            "razorpaySignature": "0" * 64,
        },
    )
    assert bad.status_code == 401

    sig = _sign_checkout(order["orderId"], "pay_verify_1", share_razorpay_secrets["key_secret"])
    ok = await client.post(
        "/api/public/share-payments/verify",
        json={
            "token": token,
            "razorpayOrderId": order["orderId"],
            "razorpayPaymentId": "pay_verify_1",
            "razorpaySignature": sig,
        },
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["paidInr"] == 2000
    assert ok.json()["dueInr"] == 0

    await db_session.refresh(booking)
    assert booking.balance_due_inr == 2000
    alloc_count = await db_session.scalar(
        select(func.count(PaymentAllocation.id)).where(PaymentAllocation.share_id == share_id)
    )
    assert alloc_count == 1


@pytest.mark.asyncio
async def test_capture_after_end_split_reduces_booking_once_without_allocation(
    client: AsyncClient,
    db_session: AsyncSession,
    share_razorpay_secrets: dict[str, str],
) -> None:
    gateway = ShareFakeRazorpayGateway()
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    _trip, _batch, booking = await _seed_group_booking(
        db_session, seat_count=2, total_amount_inr=6000, balance_due_inr=4000
    )
    shares = await _start_split_and_get_shares(client, booking.id, ops_headers)
    share_id = uuid.UUID(shares[0]["id"])
    link_res = await client.post(
        f"/api/admin/bookings/{booking.id}/split/shares/{share_id}/link",
        headers=ops_headers,
    )
    token = _extract_token(link_res.json()["url"])
    order = (await client.post("/api/public/share-payments/order", json={"token": token})).json()

    end_res = await client.post(f"/api/admin/bookings/{booking.id}/split/end", headers=ops_headers)
    assert end_res.status_code == 200

    # Link hash is cleared on end_split
    old_share = await db_session.get(BookingShare, share_id)
    assert old_share is not None
    assert old_share.pay_token_hash is None

    wh = await _post_capture_webhook(
        client,
        order_id=order["orderId"],
        payment_id="pay_after_end",
        amount_paise=order["amountPaise"],
        event_id="evt_after_end",
        secret=share_razorpay_secrets["webhook_secret"],
    )
    assert wh.status_code == 200

    await db_session.refresh(booking)
    assert booking.balance_due_inr == 2000
    alloc_count = await db_session.scalar(
        select(func.count(PaymentAllocation.id)).where(PaymentAllocation.share_id == share_id)
    )
    assert alloc_count == 0


@pytest.mark.asyncio
async def test_offline_collection_then_webhook_caps_allocation_and_flags_refund(
    client: AsyncClient,
    db_session: AsyncSession,
    share_razorpay_secrets: dict[str, str],
) -> None:
    gateway = ShareFakeRazorpayGateway()
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    _trip, _batch, booking = await _seed_group_booking(
        db_session, seat_count=2, total_amount_inr=6000, balance_due_inr=4000
    )
    shares = await _start_split_and_get_shares(client, booking.id, ops_headers)
    share_id = uuid.UUID(shares[0]["id"])
    link_res = await client.post(
        f"/api/admin/bookings/{booking.id}/split/shares/{share_id}/link",
        headers=ops_headers,
    )
    token = _extract_token(link_res.json()["url"])
    order = (await client.post("/api/public/share-payments/order", json={"token": token})).json()

    col_res = await client.post(
        f"/api/admin/bookings/{booking.id}/split/collections",
        headers={**ops_headers, "Idempotency-Key": f"idem-{uuid.uuid4().hex[:12]}"},
        json={
            "method": "UPI",
            "payerLabel": "Anu",
            "allocations": [{"shareId": str(share_id), "amountInr": 2000}],
        },
    )
    assert col_res.status_code == 201, col_res.text

    wh = await _post_capture_webhook(
        client,
        order_id=order["orderId"],
        payment_id="pay_double",
        amount_paise=order["amountPaise"],
        event_id="evt_double",
        secret=share_razorpay_secrets["webhook_secret"],
    )
    assert wh.status_code == 200

    await db_session.refresh(booking)
    share = await db_session.get(BookingShare, share_id)
    payment = await db_session.scalar(
        select(Payment).where(Payment.provider_order_id == order["orderId"])
    )
    assert share is not None and payment is not None
    assert share.paid_inr == 2000
    assert booking.balance_due_inr == 2000
    assert payment.status == "CAPTURED"
    assert payment.failure_reason is not None
    assert "refund required" in payment.failure_reason.lower()
    alloc_sum = await db_session.scalar(
        select(func.coalesce(func.sum(PaymentAllocation.amount_inr), 0)).where(
            PaymentAllocation.share_id == share_id
        )
    )
    assert alloc_sum == 2000


@pytest.mark.asyncio
async def test_expired_link_returns_404_on_resolve_and_order(
    client: AsyncClient,
    db_session: AsyncSession,
    share_razorpay_secrets: dict[str, str],
) -> None:
    gateway = ShareFakeRazorpayGateway()
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    _trip, _batch, booking = await _seed_group_booking(
        db_session, seat_count=2, total_amount_inr=6000, balance_due_inr=4000
    )
    shares = await _start_split_and_get_shares(client, booking.id, ops_headers)
    share_id = uuid.UUID(shares[0]["id"])
    link_res = await client.post(
        f"/api/admin/bookings/{booking.id}/split/shares/{share_id}/link",
        headers=ops_headers,
    )
    token = _extract_token(link_res.json()["url"])

    share = await db_session.get(BookingShare, share_id)
    assert share is not None
    share.pay_token_expires_at = datetime.now(UTC) - timedelta(minutes=1)
    await db_session.commit()

    r = await client.post("/api/public/share-payments/resolve", json={"token": token})
    assert r.status_code == 404
    o = await client.post("/api/public/share-payments/order", json={"token": token})
    assert o.status_code == 404


@pytest.mark.asyncio
async def test_content_manager_forbidden_and_authorized_payment_blocks_order(
    client: AsyncClient,
    db_session: AsyncSession,
    share_razorpay_secrets: dict[str, str],
) -> None:
    gateway = ShareFakeRazorpayGateway(capture_status="authorized")
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    cm_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    _trip, _batch, booking = await _seed_group_booking(
        db_session, seat_count=2, total_amount_inr=6000, balance_due_inr=4000
    )
    shares = await _start_split_and_get_shares(client, booking.id, ops_headers)
    share_id = shares[0]["id"]

    # Content manager forbidden on both link endpoints
    f1 = await client.post(
        f"/api/admin/bookings/{booking.id}/split/shares/{share_id}/link",
        headers=cm_headers,
    )
    assert f1.status_code == 403
    f2 = await client.post(
        f"/api/admin/bookings/{booking.id}/split/links",
        headers=cm_headers,
    )
    assert f2.status_code == 403

    # Bulk links creates links for both owing shares
    bulk = await client.post(
        f"/api/admin/bookings/{booking.id}/split/links",
        headers=ops_headers,
    )
    assert bulk.status_code == 200
    assert len(bulk.json()["links"]) == 2
    token = _extract_token(bulk.json()["links"][0]["url"])

    order = (await client.post("/api/public/share-payments/order", json={"token": token})).json()
    sig = _sign_checkout(order["orderId"], "pay_auth_1", share_razorpay_secrets["key_secret"])
    ver = await client.post(
        "/api/public/share-payments/verify",
        json={
            "token": token,
            "razorpayOrderId": order["orderId"],
            "razorpayPaymentId": "pay_auth_1",
            "razorpaySignature": sig,
        },
    )
    assert ver.status_code == 200
    assert ver.json()["hasPendingPayment"] is True

    # New order blocked with 409 while AUTHORIZED payment exists
    blocked = await client.post("/api/public/share-payments/order", json={"token": token})
    assert blocked.status_code == 409


@pytest.mark.asyncio
async def test_share_order_cannot_be_settled_through_whole_balance_verify(
    client: AsyncClient,
    db_session: AsyncSession,
    share_razorpay_secrets: dict[str, str],
) -> None:
    gateway = ShareFakeRazorpayGateway(capture_status="captured")
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    _trip, _batch, booking = await _seed_group_booking(
        db_session, seat_count=2, total_amount_inr=6000, balance_due_inr=4000
    )
    booking_id, ref, lead_email = booking.id, booking.public_reference, booking.lead_email
    shares = await _start_split_and_get_shares(client, booking_id, ops_headers)
    link_res = await client.post(
        f"/api/admin/bookings/{booking_id}/split/shares/{shares[0]['id']}/link",
        headers=ops_headers,
    )
    token = _extract_token(link_res.json()["url"])
    order = (await client.post("/api/public/share-payments/order", json={"token": token})).json()
    sig = _sign_checkout(order["orderId"], "pay_cross_1", share_razorpay_secrets["key_secret"])
    cross = await client.post(
        f"/api/public/bookings/{ref}/balance/verify",
        headers={"X-Booking-Email": lead_email},
        json={
            "razorpayOrderId": order["orderId"],
            "razorpayPaymentId": "pay_cross_1",
            "razorpaySignature": sig,
        },
    )
    assert cross.status_code == 404, cross.text
    row = await db_session.get(Booking, booking_id, populate_existing=True)
    assert row is not None and row.balance_due_inr == 4000


@pytest.mark.asyncio
async def test_failed_authorization_frees_the_share_for_a_new_payment(
    client: AsyncClient,
    db_session: AsyncSession,
    share_razorpay_secrets: dict[str, str],
) -> None:
    gateway = ShareFakeRazorpayGateway(capture_status="authorized")
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    _trip, _batch, booking = await _seed_group_booking(
        db_session, seat_count=2, total_amount_inr=6000, balance_due_inr=4000
    )
    shares = await _start_split_and_get_shares(client, booking.id, ops_headers)
    link_res = await client.post(
        f"/api/admin/bookings/{booking.id}/split/shares/{shares[0]['id']}/link",
        headers=ops_headers,
    )
    token = _extract_token(link_res.json()["url"])
    order = (await client.post("/api/public/share-payments/order", json={"token": token})).json()
    sig = _sign_checkout(order["orderId"], "pay_fail_1", share_razorpay_secrets["key_secret"])
    ver = await client.post(
        "/api/public/share-payments/verify",
        json={
            "token": token,
            "razorpayOrderId": order["orderId"],
            "razorpayPaymentId": "pay_fail_1",
            "razorpaySignature": sig,
        },
    )
    assert ver.status_code == 200 and ver.json()["hasPendingPayment"] is True
    blocked = await client.post("/api/public/share-payments/order", json={"token": token})
    assert blocked.status_code == 409

    raw = json.dumps(
        {
            "event": "payment.failed",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_fail_1",
                        "order_id": order["orderId"],
                        "amount": order["amountPaise"],
                        "currency": "INR",
                        "error_description": "Bank declined",
                    }
                }
            },
        }
    ).encode("utf-8")
    wh = await client.post(
        "/api/webhooks/razorpay",
        content=raw,
        headers={
            "Content-Type": "application/json",
            "X-Razorpay-Signature": _sign_webhook(raw, share_razorpay_secrets["webhook_secret"]),
            "X-Razorpay-Event-Id": "evt_share_fail_1",
        },
    )
    assert wh.status_code == 200, wh.text
    failed = await db_session.scalar(
        select(Payment)
        .where(Payment.provider_order_id == order["orderId"])
        .execution_options(populate_existing=True)
    )
    assert failed is not None and failed.status == "FAILED"
    again = await client.post("/api/public/share-payments/order", json={"token": token})
    assert again.status_code == 200, again.text
    assert again.json()["orderId"] != order["orderId"]
    row = await db_session.get(Booking, booking.id, populate_existing=True)
    assert row is not None and row.status == "CONFIRMED" and row.balance_due_inr == 4000
