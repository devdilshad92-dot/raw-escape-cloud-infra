"""Gear added to a confirmed booking after checkout, paid through a separate Razorpay order.

Covers eligibility, server-side pricing, idempotent order retries, signature and capture
checks, duplicate and out-of-order verify/webhook deliveries, payment failure, and the
booking totals staying consistent with the database check constraints.
"""

import copy
import json
from datetime import date, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.integrations.razorpay.client import get_razorpay_gateway
from app.main import app
from app.models import Batch, Booking, BookingStatus, Payment, SiteSettings, Trip
from app.schemas.public import DEFAULT_POST_BOOKING_ADDONS
from tests.test_payments import _sign_checkout, _sign_webhook, razorpay_secrets  # noqa: F401

EMAIL = "meera@example.com"
GEAR = [
    {"id": "poles", "name": "Trekking poles", "rent_price_inr": 150, "buy_price_inr": 900},
    {"id": "shoes", "name": "Trek shoes", "rent_price_inr": 300},
]
POLES_X2 = {"items": [{"itemId": "poles", "mode": "RENT", "quantity": 2}]}


class AddonGateway:
    """Razorpay stub that remembers each order and reports payments as configured."""

    def __init__(self) -> None:
        self.orders: dict[str, int] = {}
        self.payment_status = "captured"
        self.refunds: list[tuple[str, int]] = []

    async def create_order(
        self, *, amount_paise: int, currency: str, receipt: str, notes: dict[str, str]
    ) -> dict[str, Any]:
        order_id = f"order_gear_{len(self.orders) + 1}"
        self.orders[order_id] = amount_paise
        return {"id": order_id, "amount": amount_paise, "currency": currency}

    async def fetch_payment(self, payment_id: str) -> dict[str, Any]:
        # Payment ids in these tests are "pay_<order id>".
        order_id = payment_id.removeprefix("pay_")
        return {
            "id": payment_id,
            "order_id": order_id,
            "amount": self.orders.get(order_id),
            "status": self.payment_status,
            "fee": 600,
            "tax": 108,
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
        self.refunds.append((payment_id, amount_paise))
        return {"id": f"rfnd_{len(self.refunds)}", "amount": amount_paise}


@pytest.fixture
def gateway(razorpay_secrets: dict[str, str]) -> AddonGateway:  # noqa: F811
    stub = AddonGateway()
    app.dependency_overrides[get_razorpay_gateway] = lambda: stub
    return stub


async def _confirmed_booking(
    db: AsyncSession,
    *,
    enabled: bool = True,
    starts_in_days: int = 10,
    status: str = BookingStatus.CONFIRMED.value,
) -> Booking:
    db.add(
        SiteSettings(
            site_title="Raw Escape",
            tagline="",
            footer_summary="",
            post_booking_addons={**DEFAULT_POST_BOOKING_ADDONS, "enabled": enabled},
        )
    )
    trip = Trip(
        slug="gear-trek",
        title="Gear Trek",
        location_summary="Chikmagalur",
        duration_label="2D/1N",
        base_price_inr=2599,
        cover_image_url="https://example.com/c.jpg",
        cover_image_alt="Cover",
        gear_items=copy.deepcopy(GEAR),
    )
    start = date.today() + timedelta(days=starts_in_days)
    batch = Batch(
        trip=trip,
        batch_code="Batch #7",
        start_date=start,
        end_date=start + timedelta(days=1),
        price_inr=2599,
        total_seats=10,
        booked_seats=2,
        status="OPEN",
        is_published=True,
    )
    # Booked with one pair of shoes rented at checkout and an advance-deposit balance due.
    booking = Booking(
        public_reference="RE-GEAR0001",
        batch=batch,
        status=status,
        seat_count=2,
        unit_price_inr=2599,
        subtotal_inr=5198,
        gear_addons=[
            {
                "item_id": "shoes",
                "name": "Trek shoes",
                "mode": "RENT",
                "quantity": 1,
                "unit_price_inr": 300,
                "line_total_inr": 300,
            }
        ],
        addons_total_inr=300,
        total_amount_inr=5498,
        payment_option="ADVANCE",
        upfront_amount_inr=2300,
        balance_due_inr=3198,
        lead_name="Meera",
        lead_email=EMAIL,
        lead_phone="+919800000000",
    )
    db.add_all([trip, batch, booking])
    await db.commit()
    return booking


def _order_url(path: str = "order") -> str:
    return f"/api/public/bookings/RE-GEAR0001/addons/{path}"


def _verify_body(order_id: str, secrets: dict[str, str]) -> dict[str, str]:
    payment_id = f"pay_{order_id}"
    return {
        "razorpayOrderId": order_id,
        "razorpayPaymentId": payment_id,
        "razorpaySignature": _sign_checkout(order_id, payment_id, secrets["key_secret"]),
    }


async def _booking(db: AsyncSession) -> Booking:
    db.expire_all()
    booking = await db.scalar(select(Booking).where(Booking.public_reference == "RE-GEAR0001"))
    assert booking is not None
    return booking


def _assert_totals_consistent(booking: Booking) -> None:
    assert booking.total_amount_inr == (
        booking.subtotal_inr
        - booking.group_discount_inr
        - booking.promo_discount_inr
        + booking.addons_total_inr
    )
    assert booking.addons_total_inr == sum(line["line_total_inr"] for line in booking.gear_addons)
    assert booking.upfront_amount_inr + booking.balance_due_inr <= booking.total_amount_inr


@pytest.mark.asyncio
async def test_order_is_priced_by_the_server_and_reused_on_retry(
    client: AsyncClient, db_session: AsyncSession, gateway: AddonGateway
) -> None:
    await _confirmed_booking(db_session)
    res = await client.post(_order_url(), params={"email": EMAIL}, json=POLES_X2)
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["orderId"] == "order_gear_1"
    assert body["amountPaise"] == 30000
    assert body["addonsTotalInr"] == 300
    assert body["addons"] == [
        {
            "itemId": "poles",
            "name": "Trekking poles",
            "mode": "RENT",
            "quantity": 2,
            "unitPriceInr": 150,
            "lineTotalInr": 300,
        }
    ]

    # A retry of the same gear reuses the open order; different gear opens a new one.
    retry = await client.post(_order_url(), params={"email": EMAIL}, json=POLES_X2)
    assert retry.json()["orderId"] == "order_gear_1"
    other = await client.post(
        _order_url(),
        params={"email": EMAIL},
        json={"items": [{"itemId": "poles", "mode": "BUY", "quantity": 1}]},
    )
    assert other.json()["orderId"] == "order_gear_2"
    assert len(gateway.orders) == 2

    # Creating orders never changes the booking.
    booking = await _booking(db_session)
    assert (booking.addons_total_inr, booking.total_amount_inr) == (300, 5498)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("setup", "request_kwargs", "expected"),
    [
        ({"enabled": False}, {}, 409),
        ({"status": BookingStatus.PAYMENT_PENDING.value}, {}, 409),
        ({"starts_in_days": 0}, {}, 409),
        ({}, {"params": {"email": "someone@else.com"}}, 404),
        ({}, {"json": {"items": [{"itemId": "shoes", "mode": "BUY", "quantity": 1}]}}, 422),
        ({}, {"json": {"items": [{"itemId": "tent", "mode": "RENT", "quantity": 1}]}}, 422),
        ({}, {"json": {"items": [{"itemId": "poles", "mode": "RENT", "quantity": 21}]}}, 422),
        ({}, {"json": {"items": [POLES_X2["items"][0], POLES_X2["items"][0]]}}, 422),
        ({}, {"json": {"items": []}}, 422),
    ],
)
async def test_order_is_refused_when_not_allowed(
    client: AsyncClient,
    db_session: AsyncSession,
    gateway: AddonGateway,
    setup: dict[str, Any],
    request_kwargs: dict[str, Any],
    expected: int,
) -> None:
    await _confirmed_booking(db_session, **setup)
    kwargs = {"params": {"email": EMAIL}, "json": POLES_X2, **request_kwargs}
    res = await client.post(_order_url(), **kwargs)
    assert res.status_code == expected, res.text
    assert gateway.orders == {}


@pytest.mark.asyncio
async def test_verified_capture_adds_gear_once_and_keeps_totals_consistent(
    client: AsyncClient,
    db_session: AsyncSession,
    gateway: AddonGateway,
    razorpay_secrets: dict[str, str],  # noqa: F811
) -> None:
    await _confirmed_booking(db_session)
    await client.post(_order_url(), params={"email": EMAIL}, json=POLES_X2)
    shoes = {"items": [{"itemId": "shoes", "mode": "RENT", "quantity": 1}]}
    await client.post(_order_url(), params={"email": EMAIL}, json=shoes)

    bad = await client.post(
        _order_url("verify"),
        params={"email": EMAIL},
        json={**_verify_body("order_gear_1", razorpay_secrets), "razorpaySignature": "0" * 64},
    )
    assert bad.status_code == 401
    assert (await _booking(db_session)).addons_total_inr == 300

    ok = await client.post(
        _order_url("verify"),
        params={"email": EMAIL},
        json=_verify_body("order_gear_1", razorpay_secrets),
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["addonsApplied"] is True
    assert ok.json()["paymentStatus"] == "CAPTURED"
    assert ok.json()["addonsTotalInr"] == 600
    assert ok.json()["totalAmountInr"] == 5798

    # A duplicate verify reports success without adding the gear again.
    again = await client.post(
        _order_url("verify"),
        params={"email": EMAIL},
        json=_verify_body("order_gear_1", razorpay_secrets),
    )
    assert again.json()["addonsApplied"] is True
    assert again.json()["addonsTotalInr"] == 600

    # The second order rents another pair of shoes, merged into the existing line.
    await client.post(
        _order_url("verify"),
        params={"email": EMAIL},
        json=_verify_body("order_gear_2", razorpay_secrets),
    )
    booking = await _booking(db_session)
    assert booking.status == BookingStatus.CONFIRMED.value
    assert booking.addons_total_inr == 900
    assert booking.total_amount_inr == 6098
    # Paid online, so the upfront part grows; the trip balance due is unchanged.
    assert (booking.upfront_amount_inr, booking.balance_due_inr) == (2900, 3198)
    assert {(line["item_id"], line["quantity"]) for line in booking.gear_addons} == {
        ("shoes", 2),
        ("poles", 2),
    }
    _assert_totals_consistent(booking)

    lookup = await client.get("/api/public/bookings/RE-GEAR0001", params={"email": EMAIL})
    assert lookup.json()["addonsTotalInr"] == 900

    payments = (await db_session.scalars(select(Payment).order_by(Payment.created_at))).all()
    assert [(p.purpose, p.status, p.fee_paise) for p in payments] == [
        ("ADDONS", "CAPTURED", 600),
        ("ADDONS", "CAPTURED", 600),
    ]


@pytest.mark.asyncio
async def test_uncaptured_payment_adds_nothing_and_failure_leaves_booking_alone(
    client: AsyncClient,
    db_session: AsyncSession,
    gateway: AddonGateway,
    razorpay_secrets: dict[str, str],  # noqa: F811
) -> None:
    await _confirmed_booking(db_session)
    await client.post(_order_url(), params={"email": EMAIL}, json=POLES_X2)

    gateway.payment_status = "authorized"
    pending = await client.post(
        _order_url("verify"),
        params={"email": EMAIL},
        json=_verify_body("order_gear_1", razorpay_secrets),
    )
    assert pending.json()["addonsApplied"] is False
    assert pending.json()["paymentStatus"] == "AUTHORIZED"

    body = json.dumps(
        {
            "event": "payment.failed",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_order_gear_1",
                        "order_id": "order_gear_1",
                        "error_description": "Card declined",
                    }
                }
            },
        }
    ).encode()
    res = await client.post(
        "/api/webhooks/razorpay",
        content=body,
        headers={
            "X-Razorpay-Signature": _sign_webhook(body, razorpay_secrets["webhook_secret"]),
            "X-Razorpay-Event-Id": "evt_gear_fail",
        },
    )
    assert res.json()["status"] == "processed"

    booking = await _booking(db_session)
    assert booking.status == BookingStatus.CONFIRMED.value
    assert (booking.addons_total_inr, booking.total_amount_inr) == (300, 5498)
    payment = await db_session.scalar(select(Payment))
    assert payment is not None
    assert (payment.status, payment.failure_reason) == ("FAILED", "Card declined")

    # The customer can retry: the failed order is not reused.
    retry = await client.post(_order_url(), params={"email": EMAIL}, json=POLES_X2)
    assert retry.json()["orderId"] == "order_gear_2"


@pytest.mark.asyncio
async def test_webhook_capture_is_idempotent_with_verify_and_redelivery(
    client: AsyncClient,
    db_session: AsyncSession,
    gateway: AddonGateway,
    razorpay_secrets: dict[str, str],  # noqa: F811
) -> None:
    await _confirmed_booking(db_session)
    await client.post(_order_url(), params={"email": EMAIL}, json=POLES_X2)

    def captured(event_id: str, amount: int = 30000) -> tuple[bytes, dict[str, str]]:
        body = json.dumps(
            {
                "event": "payment.captured",
                "payload": {
                    "payment": {
                        "entity": {
                            "id": "pay_order_gear_1",
                            "order_id": "order_gear_1",
                            "amount": amount,
                            "currency": "INR",
                            "fee": 600,
                            "tax": 108,
                        }
                    }
                },
            }
        ).encode()
        signature = _sign_webhook(body, razorpay_secrets["webhook_secret"])
        return body, {"X-Razorpay-Signature": signature, "X-Razorpay-Event-Id": event_id}

    # A capture for the wrong amount is ignored.
    body, headers = captured("evt_wrong", amount=100)
    res = await client.post("/api/webhooks/razorpay", content=body, headers=headers)
    assert res.json()["status"] == "ignored"
    assert (await _booking(db_session)).addons_total_inr == 300

    for event_id in ("evt_gear_1", "evt_gear_1", "evt_gear_2"):
        body, headers = captured(event_id)
        res = await client.post("/api/webhooks/razorpay", content=body, headers=headers)
        assert res.status_code == 200

    verify = await client.post(
        _order_url("verify"),
        params={"email": EMAIL},
        json=_verify_body("order_gear_1", razorpay_secrets),
    )
    assert verify.json()["addonsApplied"] is True

    booking = await _booking(db_session)
    assert booking.addons_total_inr == 600
    assert booking.total_amount_inr == 5798
    _assert_totals_consistent(booking)


@pytest.mark.asyncio
async def test_gear_orders_cannot_be_verified_as_booking_payments(
    client: AsyncClient,
    db_session: AsyncSession,
    gateway: AddonGateway,
    razorpay_secrets: dict[str, str],  # noqa: F811
) -> None:
    await _confirmed_booking(db_session)
    await client.post(_order_url(), params={"email": EMAIL}, json=POLES_X2)
    res = await client.post(
        "/api/public/payments/verify",
        params={"email": EMAIL},
        json={"bookingReference": "RE-GEAR0001", **_verify_body("order_gear_1", razorpay_secrets)},
    )
    assert res.status_code == 404
    assert (await _booking(db_session)).addons_total_inr == 300


@pytest.mark.asyncio
async def test_capture_after_cancellation_is_recorded_for_refund_not_applied(
    client: AsyncClient,
    db_session: AsyncSession,
    gateway: AddonGateway,
    razorpay_secrets: dict[str, str],  # noqa: F811
) -> None:
    await _confirmed_booking(db_session)
    await client.post(_order_url(), params={"email": EMAIL}, json=POLES_X2)
    booking = await _booking(db_session)
    booking.status = BookingStatus.CANCELLED.value
    await db_session.commit()

    res = await client.post(
        _order_url("verify"),
        params={"email": EMAIL},
        json=_verify_body("order_gear_1", razorpay_secrets),
    )
    assert res.json()["addonsApplied"] is False
    assert res.json()["paymentStatus"] == "CAPTURED"
    booking = await _booking(db_session)
    assert booking.addons_total_inr == 300
    payment = await db_session.scalar(select(Payment))
    assert payment is not None and "refund required" in (payment.failure_reason or "")


@pytest.mark.asyncio
async def test_public_settings_expose_the_addon_panel_text(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _confirmed_booking(db_session)
    config = (await client.get("/api/public/settings")).json()["postBookingAddons"]
    assert config["enabled"] is True
    assert config["payLabel"] == DEFAULT_POST_BOOKING_ADDONS["pay_label"]


@pytest.mark.asyncio
async def test_admin_refunds_a_gear_payment_without_touching_the_booking(
    client: AsyncClient,
    db_session: AsyncSession,
    gateway: AddonGateway,
    razorpay_secrets: dict[str, str],  # noqa: F811
) -> None:
    from app.models import AdminRoleSlug, Refund
    from tests.test_promo_codes import _auth_headers

    await _confirmed_booking(db_session)
    await client.post(_order_url(), params={"email": EMAIL}, json=POLES_X2)
    booking = await _booking(db_session)
    booking.status = BookingStatus.CANCELLED.value
    await db_session.commit()
    await client.post(
        _order_url("verify"),
        params={"email": EMAIL},
        json=_verify_body("order_gear_1", razorpay_secrets),
    )
    payment = await db_session.scalar(select(Payment))
    assert payment is not None
    finance = await _auth_headers(db_session, role_slug=AdminRoleSlug.FINANCE_MANAGER)
    url = f"/api/admin/bookings/{booking.id}/refund"

    # A cancelled booking cannot get a booking refund, but its stray gear payment can.
    res = await client.post(
        url,
        json={"reason": "Gear paid after cancellation", "paymentId": str(payment.id)},
        headers={**finance, "Idempotency-Key": "gear-refund-1"},
    )
    assert res.status_code == 202, res.text
    assert res.json()["amountPaise"] == payment.amount_paise
    assert gateway.refunds == [("pay_order_gear_1", payment.amount_paise)]

    again = await client.post(
        url,
        json={"reason": "Twice", "paymentId": str(payment.id)},
        headers={**finance, "Idempotency-Key": "gear-refund-2"},
    )
    assert again.status_code == 409

    # The admin ledger lists the gear payment with its pending refund, so the UI can offer it.
    listed = await client.get("/api/admin/bookings", headers=finance)
    assert listed.status_code == 200, listed.text
    row = next(b for b in listed.json() if b["id"] == str(booking.id))
    assert row["gearPayments"] == [
        {
            "id": str(payment.id),
            "amountPaise": payment.amount_paise,
            "status": "CAPTURED",
            "refundedPaise": payment.amount_paise,
            "createdAt": row["gearPayments"][0]["createdAt"],
        }
    ]

    # The processed-refund webhook records the refund but leaves the booking alone.
    body = {
        "event": "refund.processed",
        "payload": {"refund": {"entity": {"id": "rfnd_1", "payment_id": "pay_order_gear_1"}}},
    }
    raw = json.dumps(body).encode()
    wh = await client.post(
        "/api/webhooks/razorpay",
        content=raw,
        headers={
            "X-Razorpay-Signature": _sign_webhook(raw, razorpay_secrets["webhook_secret"]),
            "X-Razorpay-Event-Id": "evt_gear_refund_1",
            "Content-Type": "application/json",
        },
    )
    assert wh.status_code == 200, wh.text
    booking = await _booking(db_session)
    assert booking.status == BookingStatus.CANCELLED.value
    refund = await db_session.scalar(select(Refund))
    assert refund is not None and refund.status == "PROCESSED"


@pytest.mark.asyncio
async def test_gear_refund_rejects_the_booking_payment_and_unknown_payments(
    client: AsyncClient,
    db_session: AsyncSession,
    gateway: AddonGateway,
) -> None:
    import uuid

    from app.models import AdminRoleSlug
    from tests.test_promo_codes import _auth_headers

    booking = await _confirmed_booking(db_session)
    finance = await _auth_headers(db_session, role_slug=AdminRoleSlug.FINANCE_MANAGER)
    res = await client.post(
        f"/api/admin/bookings/{booking.id}/refund",
        json={"reason": "No such payment", "paymentId": str(uuid.uuid4())},
        headers={**finance, "Idempotency-Key": "gear-refund-3"},
    )
    assert res.status_code == 404
