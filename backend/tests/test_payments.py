import hashlib
import hmac
import json
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import create_access_token, hash_password
from app.integrations.razorpay.client import get_razorpay_gateway
from app.main import app
from app.models import (
    AdminRoleSlug,
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    BookingStatus,
    Refund,
    Trip,
)
from app.services.admin_auth import ensure_default_roles


class FakeRazorpayGateway:
    """In-memory deterministic Razorpay gateway stub for integration testing."""

    def __init__(self, *, capture_status: str = "captured") -> None:
        self.capture_status = capture_status
        self.order_counter = 0
        self.refund_counter = 0

    async def create_order(
        self,
        *,
        amount_paise: int,
        currency: str,
        receipt: str,
        notes: dict[str, str],
    ) -> dict[str, Any]:
        self.order_counter += 1
        return {
            "id": f"order_test_{self.order_counter}",
            "amount": amount_paise,
            "currency": currency,
            "receipt": receipt,
            "notes": notes,
        }

    async def fetch_payment(self, payment_id: str) -> dict[str, Any]:
        return {
            "id": payment_id,
            "order_id": f"order_test_{self.order_counter}",
            "amount": 519800,
            "status": self.capture_status,
            "fee": 10396,
            "tax": 1871,
        }

    async def create_refund(
        self,
        *,
        payment_id: str,
        amount_paise: int,
        notes: dict[str, str],
        idempotency_key: str,
        receipt: str,
    ) -> dict[str, Any]:
        self.refund_counter += 1
        return {
            "id": f"rfnd_test_{self.refund_counter}",
            "payment_id": payment_id,
            "amount": amount_paise,
            "notes": notes,
        }


def _sign_checkout(order_id: str, payment_id: str, secret: str) -> str:
    return hmac.new(
        secret.encode("utf-8"),
        f"{order_id}|{payment_id}".encode(),
        hashlib.sha256,
    ).hexdigest()


def _sign_webhook(raw_body: bytes, secret: str) -> str:
    return hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()


@pytest.fixture
def razorpay_secrets(monkeypatch: pytest.MonkeyPatch) -> dict[str, str]:
    monkeypatch.setenv("RAZORPAY_KEY_ID", "rzp_test_key_123")
    monkeypatch.setenv("RAZORPAY_KEY_SECRET", "rzp_test_secret_123")
    monkeypatch.setenv("RAZORPAY_WEBHOOK_SECRET", "rzp_webhook_secret_123")
    get_settings.cache_clear()
    yield {
        "key_id": "rzp_test_key_123",
        "key_secret": "rzp_test_secret_123",
        "webhook_secret": "rzp_webhook_secret_123",
    }
    get_settings.cache_clear()


async def _setup_batch_and_reservation(
    client: AsyncClient,
    db: AsyncSession,
    *,
    total_seats: int = 10,
    booked_seats: int = 2,
    seat_count: int = 2,
) -> tuple[Batch, str, str]:
    trip = Trip(
        slug=f"netravathi-{total_seats}-{booked_seats}-{seat_count}",
        title="Netravathi Peak Trek",
        location_summary="Chikmagalur",
        duration_label="2D/1N",
        difficulty="Moderate",
        base_price_inr=2599,
        cover_image_url="https://example.com/netravathi.jpg",
        cover_image_alt="Netravathi",
        is_published=True,
    )
    batch = Batch(
        trip=trip,
        batch_code=f"Batch #{total_seats}{booked_seats}{seat_count}",
        start_date=date.today() + timedelta(days=5),
        end_date=date.today() + timedelta(days=6),
        price_inr=2599,
        total_seats=total_seats,
        booked_seats=booked_seats,
        reserved_seats=0,
        status="OPEN",
        is_published=True,
    )
    db.add_all([trip, batch])
    await db.commit()
    await db.refresh(batch)

    res = await client.post(
        "/api/public/bookings",
        json={
            "batchId": str(batch.id),
            "seatCount": seat_count,
            "leadName": "Arjun Nair",
            "leadEmail": "arjun@example.com",
            "leadPhone": "+919845000001",
        },
    )
    assert res.status_code == 201
    return batch, res.json()["publicReference"], res.json()["lookupToken"]


@pytest.mark.asyncio
async def test_payment_order_signature_verify_and_idempotent_webhook(
    client: AsyncClient,
    db_session: AsyncSession,
    razorpay_secrets: dict[str, str],
) -> None:
    gateway = FakeRazorpayGateway(capture_status="authorized")
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway

    batch, ref, token = await _setup_batch_and_reservation(client, db_session)

    order_res = await client.post(
        "/api/public/payments/order",
        params={"token": token},
        json={"bookingReference": ref},
    )
    assert order_res.status_code == 201
    order_data = order_res.json()
    assert order_data["orderId"] == "order_test_1"
    assert order_data["amountPaise"] == 519800
    assert order_data["keyId"] == "rzp_test_key_123"

    # Second call reuses existing CREATED order idempotently
    replay_order = await client.post(
        "/api/public/payments/order",
        params={"token": token},
        json={"bookingReference": ref},
    )
    assert replay_order.status_code == 201
    assert replay_order.json()["orderId"] == "order_test_1"
    assert gateway.order_counter == 1

    # Invalid signature must fail with 401
    bad_verify = await client.post(
        "/api/public/payments/verify",
        params={"token": token},
        json={
            "bookingReference": ref,
            "razorpayOrderId": "order_test_1",
            "razorpayPaymentId": "pay_test_1",
            "razorpaySignature": "0" * 64,
        },
    )
    assert bad_verify.status_code == 401

    # Valid signature when gateway only reports "authorized" must NOT confirm booking
    sig = _sign_checkout("order_test_1", "pay_test_1", razorpay_secrets["key_secret"])
    auth_verify = await client.post(
        "/api/public/payments/verify",
        params={"token": token},
        json={
            "bookingReference": ref,
            "razorpayOrderId": "order_test_1",
            "razorpayPaymentId": "pay_test_1",
            "razorpaySignature": sig,
        },
    )
    assert auth_verify.status_code == 200
    assert auth_verify.json()["signatureVerified"] is True
    assert auth_verify.json()["bookingStatus"] == "PAYMENT_PENDING"

    # Webhook signature verification uses unmodified raw body
    webhook_payload = json.dumps(
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_test_1",
                        "order_id": "order_test_1",
                        "amount": 519800,
                        "currency": "INR",
                        "fee": 10396,
                        "tax": 1871,
                    }
                }
            },
        }
    ).encode("utf-8")

    bad_wh = await client.post(
        "/api/webhooks/razorpay",
        content=webhook_payload,
        headers={"X-Razorpay-Signature": "bad_sig", "X-Razorpay-Event-Id": "evt_cap_1"},
    )
    assert bad_wh.status_code == 401

    wh_sig = _sign_webhook(webhook_payload, razorpay_secrets["webhook_secret"])
    good_wh = await client.post(
        "/api/webhooks/razorpay",
        content=webhook_payload,
        headers={"X-Razorpay-Signature": wh_sig, "X-Razorpay-Event-Id": "evt_cap_1"},
    )
    assert good_wh.status_code == 200
    assert good_wh.json()["status"] == "processed"

    await db_session.refresh(batch)
    assert batch.reserved_seats == 0
    assert batch.booked_seats == 4

    # Duplicate webhook delivery must be ignored idempotently
    dup_wh = await client.post(
        "/api/webhooks/razorpay",
        content=webhook_payload,
        headers={"X-Razorpay-Signature": wh_sig, "X-Razorpay-Event-Id": "evt_cap_1"},
    )
    assert dup_wh.status_code == 200
    assert dup_wh.json()["status"] == "duplicate_ignored"

    await db_session.refresh(batch)
    assert batch.booked_seats == 4


@pytest.mark.asyncio
async def test_payment_failed_and_out_of_order_webhook_safety(
    client: AsyncClient,
    db_session: AsyncSession,
    razorpay_secrets: dict[str, str],
) -> None:
    gateway = FakeRazorpayGateway(capture_status="captured")
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway

    batch, ref, token = await _setup_batch_and_reservation(client, db_session)
    await client.post(
        "/api/public/payments/order",
        params={"token": token},
        json={"bookingReference": ref},
    )

    fail_body = json.dumps(
        {
            "event": "payment.failed",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_fail_1",
                        "order_id": "order_test_1",
                        "error_description": "Bank declined",
                    }
                }
            },
        }
    ).encode("utf-8")
    fail_sig = _sign_webhook(fail_body, razorpay_secrets["webhook_secret"])
    fail_res = await client.post(
        "/api/webhooks/razorpay",
        content=fail_body,
        headers={"X-Razorpay-Signature": fail_sig, "X-Razorpay-Event-Id": "evt_fail_1"},
    )
    assert fail_res.status_code == 200

    await db_session.refresh(batch)
    assert batch.reserved_seats == 0

    booking = await db_session.scalar(select(Booking).where(Booking.public_reference == ref))
    assert booking is not None
    assert booking.status == BookingStatus.PAYMENT_FAILED.value

    # Now confirm a second order and verify an out-of-order payment.failed is ignored
    batch2, ref2, token2 = await _setup_batch_and_reservation(
        client, db_session, total_seats=6, booked_seats=0, seat_count=2
    )
    order2 = await client.post(
        "/api/public/payments/order",
        params={"token": token2},
        json={"bookingReference": ref2},
    )
    order2_id = order2.json()["orderId"]
    cap_body = json.dumps(
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_cap_2",
                        "order_id": order2_id,
                        "amount": 519800,
                        "currency": "INR",
                    }
                }
            },
        }
    ).encode("utf-8")
    await client.post(
        "/api/webhooks/razorpay",
        content=cap_body,
        headers={
            "X-Razorpay-Signature": _sign_webhook(cap_body, razorpay_secrets["webhook_secret"]),
            "X-Razorpay-Event-Id": "evt_cap_2",
        },
    )

    ooo_fail = json.dumps(
        {
            "event": "payment.failed",
            "payload": {"payment": {"entity": {"id": "pay_cap_2", "order_id": order2_id}}},
        }
    ).encode("utf-8")
    ooo_res = await client.post(
        "/api/webhooks/razorpay",
        content=ooo_fail,
        headers={
            "X-Razorpay-Signature": _sign_webhook(ooo_fail, razorpay_secrets["webhook_secret"]),
            "X-Razorpay-Event-Id": "evt_ooo_fail",
        },
    )
    assert ooo_res.status_code == 200
    assert ooo_res.json()["status"] == "ignored"

    booking2 = await db_session.scalar(select(Booking).where(Booking.public_reference == ref2))
    assert booking2 is not None
    assert booking2.status == BookingStatus.CONFIRMED.value
    await db_session.refresh(batch2)
    assert batch2.booked_seats == 2


@pytest.mark.asyncio
async def test_delayed_webhook_on_expired_booking_respects_capacity(
    client: AsyncClient,
    db_session: AsyncSession,
    razorpay_secrets: dict[str, str],
) -> None:
    gateway = FakeRazorpayGateway()
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway

    batch, ref, token = await _setup_batch_and_reservation(
        client, db_session, total_seats=2, booked_seats=0, seat_count=2
    )
    order_res = await client.post(
        "/api/public/payments/order",
        params={"token": token},
        json={"bookingReference": ref},
    )
    order_id = order_res.json()["orderId"]

    # Simulate reservation expiring and another customer booking the 2 seats
    booking = await db_session.scalar(select(Booking).where(Booking.public_reference == ref))
    assert booking is not None
    booking.status = BookingStatus.EXPIRED.value
    batch.reserved_seats = 0
    batch.booked_seats = 2
    batch.status = "FULL"
    await db_session.commit()

    cap_body = json.dumps(
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_delayed_1",
                        "order_id": order_id,
                        "amount": 519800,
                        "currency": "INR",
                    }
                }
            },
        }
    ).encode("utf-8")
    res = await client.post(
        "/api/webhooks/razorpay",
        content=cap_body,
        headers={
            "X-Razorpay-Signature": _sign_webhook(cap_body, razorpay_secrets["webhook_secret"]),
            "X-Razorpay-Event-Id": "evt_delayed_1",
        },
    )
    assert res.status_code == 200

    await db_session.refresh(booking)
    await db_session.refresh(batch)
    assert batch.booked_seats == 2
    assert booking.status == BookingStatus.REFUND_PENDING.value


@pytest.mark.asyncio
async def test_admin_refund_rbac_and_webhook_completion(
    client: AsyncClient,
    db_session: AsyncSession,
    razorpay_secrets: dict[str, str],
) -> None:
    gateway = FakeRazorpayGateway()
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway

    roles = await ensure_default_roles(db_session)
    content_admin = AdminUser(
        email="content@rawescape.in",
        full_name="Content",
        password_hash=hash_password("Pass12345!"),
        role_id=roles[AdminRoleSlug.CONTENT_MANAGER.value].id,
    )
    finance_admin = AdminUser(
        email="finance@rawescape.in",
        full_name="Finance",
        password_hash=hash_password("Pass12345!"),
        role_id=roles[AdminRoleSlug.FINANCE_MANAGER.value].id,
    )
    db_session.add_all([content_admin, finance_admin])
    await db_session.commit()

    batch, ref, token = await _setup_batch_and_reservation(client, db_session)
    order_res = await client.post(
        "/api/public/payments/order",
        params={"token": token},
        json={"bookingReference": ref},
    )
    order_id = order_res.json()["orderId"]

    cap_body = json.dumps(
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_ref_1",
                        "order_id": order_id,
                        "amount": 519800,
                        "currency": "INR",
                    }
                }
            },
        }
    ).encode("utf-8")
    await client.post(
        "/api/webhooks/razorpay",
        content=cap_body,
        headers={
            "X-Razorpay-Signature": _sign_webhook(cap_body, razorpay_secrets["webhook_secret"]),
            "X-Razorpay-Event-Id": "evt_cap_ref",
        },
    )

    booking = await db_session.scalar(select(Booking).where(Booking.public_reference == ref))
    assert booking is not None

    content_token, _ = create_access_token(
        subject=str(content_admin.id),
        role=AdminRoleSlug.CONTENT_MANAGER.value,
        permissions=["trips:write"],
    )
    forbidden_res = await client.post(
        f"/api/admin/bookings/{booking.id}/refund",
        headers={"Authorization": f"Bearer {content_token}"},
        json={"reason": "Customer requested cancellation"},
    )
    assert forbidden_res.status_code == 403

    finance_token, _ = create_access_token(
        subject=str(finance_admin.id),
        role=AdminRoleSlug.FINANCE_MANAGER.value,
        permissions=["refunds:write"],
    )
    refund_res = await client.post(
        f"/api/admin/bookings/{booking.id}/refund",
        headers={
            "Authorization": f"Bearer {finance_token}",
            "Idempotency-Key": "refund-request-1",
        },
        json={"reason": "Customer requested cancellation"},
    )
    assert refund_res.status_code == 202
    assert refund_res.json()["status"] == "PENDING"
    assert refund_res.json()["providerRefundId"] == "rfnd_test_1"

    await db_session.refresh(booking)
    assert booking.status == BookingStatus.REFUND_PENDING.value

    audit = await db_session.scalar(
        select(AuditLog).where(
            AuditLog.actor_admin_id == finance_admin.id,
            AuditLog.action == "refund.requested",
        )
    )
    assert audit is not None

    # Webhook finalizes refund and releases seats
    rfnd_body = json.dumps(
        {
            "event": "refund.processed",
            "payload": {
                "refund": {"entity": {"id": "rfnd_test_1", "payment_id": "pay_ref_1"}}
            },
        }
    ).encode("utf-8")
    rfnd_wh = await client.post(
        "/api/webhooks/razorpay",
        content=rfnd_body,
        headers={
            "X-Razorpay-Signature": _sign_webhook(rfnd_body, razorpay_secrets["webhook_secret"]),
            "X-Razorpay-Event-Id": "evt_rfnd_1",
        },
    )
    assert rfnd_wh.status_code == 200

    await db_session.refresh(booking)
    await db_session.refresh(batch)
    assert booking.status == BookingStatus.REFUNDED.value
    assert batch.booked_seats == 2

    refund_row = await db_session.scalar(
        select(Refund).where(Refund.provider_refund_id == "rfnd_test_1")
    )
    assert refund_row is not None
    assert refund_row.status == "PROCESSED"


@pytest.mark.asyncio
async def test_create_order_rejects_expired_reservation(
    client: AsyncClient,
    db_session: AsyncSession,
    razorpay_secrets: dict[str, str],
) -> None:
    gateway = FakeRazorpayGateway()
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway

    batch, ref, token = await _setup_batch_and_reservation(client, db_session)
    booking = await db_session.scalar(select(Booking).where(Booking.public_reference == ref))
    assert booking is not None
    booking.reserved_until = datetime.now(UTC) - timedelta(minutes=1)
    await db_session.commit()

    res = await client.post(
        "/api/public/payments/order",
        params={"token": token},
        json={"bookingReference": ref},
    )
    assert res.status_code == 409

    await db_session.refresh(booking)
    await db_session.refresh(batch)
    assert booking.status == BookingStatus.EXPIRED.value
    assert batch.reserved_seats == 0
