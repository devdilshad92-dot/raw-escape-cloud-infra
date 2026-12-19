import hashlib
import hmac
import json
import uuid
from collections.abc import Generator
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import get_settings
from app.core.exceptions import ConflictError
from app.core.security import create_booking_lookup_token
from app.models import (
    AdminRoleSlug,
    AdminUser,
    Batch,
    Booking,
    BookingStatus,
    Payment,
    PaymentPurpose,
    Refund,
    SiteSettings,
    Trip,
)
from app.schemas.booking import (
    BookingCreateRequest,
    SafetyProfileTravelerUpdate,
    SafetyProfileUpdateRequest,
)
from app.schemas.payment import AddonOrderRequest, PaymentVerifyRequest, RefundCreateRequest
from app.schemas.public import DEFAULT_POST_BOOKING_ADDONS
from app.services import addons as addons_service
from app.services import booking as booking_service
from app.services.admin_auth import ensure_default_roles
from app.services.booking import (
    ALLOWED_BOOKING_TRANSITIONS,
    _as_utc,
    create_seat_reservation,
    release_expired_reservations,
    update_safety_profile,
)
from app.services.payment import (
    create_balance_order,
    create_payment_order,
    initiate_admin_refund,
    process_razorpay_webhook,
    verify_balance_payment,
    verify_payment_callback,
)
from tests.contacts import LEAD_CONTACT_FIELDS


@pytest.fixture(autouse=True)
def razorpay_secrets(monkeypatch: pytest.MonkeyPatch) -> Generator[None, None, None]:
    """Use fixed test secrets, so signatures never depend on a developer's .env file."""
    monkeypatch.setenv("RAZORPAY_KEY_ID", "rzp_test_key_123")
    monkeypatch.setenv("RAZORPAY_KEY_SECRET", "rzp_test_secret_123")
    monkeypatch.setenv("RAZORPAY_WEBHOOK_SECRET", "rzp_webhook_secret_123")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


class _FakeGateway:
    def __init__(self, *, fail_order: bool = False) -> None:
        self.counter = 0
        self.fail_order = fail_order
        self.payments: dict[str, dict[str, Any]] = {}
        self.orders_created: list[dict[str, Any]] = []
        self.refunds_created: list[dict[str, Any]] = []

    async def create_order(
        self,
        *,
        amount_paise: int,
        currency: str,
        receipt: str,
        notes: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        if self.fail_order:
            raise RuntimeError("Gateway down")
        self.counter += 1
        order_id = f"order_test_{self.counter}"
        self.orders_created.append(
            {
                "id": order_id,
                "amount": amount_paise,
                "currency": currency,
                "receipt": receipt,
                "notes": notes or {},
            }
        )
        return {"id": order_id, "amount": amount_paise, "currency": currency}

    async def fetch_payment(self, payment_id: str) -> dict[str, Any]:
        return self.payments[payment_id]

    async def create_refund(
        self,
        *,
        payment_id: str,
        amount_paise: int,
        notes: dict[str, Any] | None = None,
        idempotency_key: str,
        receipt: str,
    ) -> dict[str, Any]:
        self.counter += 1
        refund_id = f"rfnd_test_{self.counter}"
        self.refunds_created.append(
            {
                "id": refund_id,
                "payment_id": payment_id,
                "amount": amount_paise,
                "notes": notes or {},
            }
        )
        return {"id": refund_id, "payment_id": payment_id, "amount": amount_paise}


def _sign_checkout(order_id: str, payment_id: str) -> str:
    secret = get_settings().razorpay_key_secret.encode("utf-8")
    return hmac.new(secret, f"{order_id}|{payment_id}".encode(), hashlib.sha256).hexdigest()


def _sign_webhook(raw_body: bytes) -> str:
    secret = get_settings().razorpay_webhook_secret.encode("utf-8")
    return hmac.new(secret, raw_body, hashlib.sha256).hexdigest()


async def _send_webhook(
    db: AsyncSession, body: dict[str, Any], *, event_id: str | None = None
) -> dict[str, Any]:
    raw = json.dumps(body).encode("utf-8")
    sig = _sign_webhook(raw)
    res = await process_razorpay_webhook(
        db, raw_body=raw, signature=sig, event_id_header=event_id or f"evt_{uuid.uuid4().hex}"
    )
    return res.model_dump()


async def _seed_trip_and_batch(
    db: AsyncSession,
    *,
    total_seats: int = 10,
    price_inr: int = 5000,
    advance_amount_inr: int | None = 2000,
    start_offset_days: int = 10,
    gear_items: list[dict[str, Any]] | None = None,
) -> tuple[Trip, Batch, AdminUser]:
    settings_row = await db.scalar(select(SiteSettings).limit(1))
    if settings_row is None:
        settings_row = SiteSettings(
            site_title="Raw Escape",
            tagline="Treks",
            enable_squad_referrals=True,
            post_booking_addons={**DEFAULT_POST_BOOKING_ADDONS, "enabled": True},
        )
        db.add(settings_row)
    roles = await ensure_default_roles(db)
    admin = AdminUser(
        email=f"fin_{uuid.uuid4().hex[:6]}@rawescape.in",
        full_name="Finance Manager",
        password_hash="unused",
        role_id=roles[AdminRoleSlug.FINANCE_MANAGER.value].id,
    )
    trip = Trip(
        slug=f"trek-{uuid.uuid4().hex[:8]}",
        title="Netravathi Peak",
        location_summary="Chikmagalur",
        duration_label="2D/1N",
        base_price_inr=price_inr,
        advance_amount_inr=advance_amount_inr,
        cover_image_url="https://example.com/c.jpg",
        cover_image_alt="Cover",
        gear_items=gear_items or [],
        is_published=True,
    )
    start = date.today() + timedelta(days=start_offset_days)
    batch = Batch(
        trip=trip,
        batch_code=f"NET-{uuid.uuid4().hex[:5].upper()}",
        start_date=start,
        end_date=start + timedelta(days=1),
        price_inr=price_inr,
        advance_amount_inr=advance_amount_inr,
        total_seats=total_seats,
        status="OPEN",
        is_published=True,
    )
    db.add_all([admin, trip, batch])
    await db.commit()
    return trip, batch, admin


async def _create_confirmed_booking(
    db: AsyncSession,
    batch: Batch,
    *,
    seat_count: int = 2,
    payment_option: str = "FULL",
    gateway: _FakeGateway | None = None,
) -> tuple[Booking, Payment, str]:
    gw = gateway or _FakeGateway()
    created, _ = await create_seat_reservation(
        db,
        BookingCreateRequest(
            batch_id=batch.id,
            seat_count=seat_count,
            lead_name="Asha Menon",
            lead_email="asha@example.com",
            lead_phone="+919876543210",
            payment_option=payment_option,
            travelers=[
                {"full_name": "Asha Menon", "age": 26, **LEAD_CONTACT_FIELDS},
                {"full_name": "Binu Raj", "age": 28},
            ][:seat_count],
        ),
    )
    token = created.lookup_token or create_booking_lookup_token(created.public_reference)
    order = await create_payment_order(
        db, booking_reference=created.public_reference, gateway=gw, lookup_token=token
    )
    pid = f"pay_{uuid.uuid4().hex[:8]}"
    gw.payments[pid] = {
        "id": pid,
        "status": "captured",
        "order_id": order.order_id,
        "amount": order.amount_paise,
        "currency": "INR",
    }
    await verify_payment_callback(
        db,
        payload=PaymentVerifyRequest(
            booking_reference=created.public_reference,
            razorpay_order_id=order.order_id,
            razorpay_payment_id=pid,
            razorpay_signature=_sign_checkout(order.order_id, pid),
        ),
        gateway=gw,
        lookup_token=token,
    )
    booking = (
        await db.execute(
            select(Booking)
            .options(
                selectinload(Booking.payments),
                selectinload(Booking.refunds),
                selectinload(Booking.travelers),
                selectinload(Booking.status_history),
            )
            .where(Booking.public_reference == created.public_reference)
        )
    ).scalar_one()
    payment = next(p for p in booking.payments if p.purpose == PaymentPurpose.BOOKING.value)
    return booking, payment, token


# --- Point 1: Balance webhook & verify idempotency ---


@pytest.mark.asyncio
async def test_balance_webhook_then_verify_clears_balance_once(
    db_session: AsyncSession,
) -> None:
    _, batch, _ = await _seed_trip_and_batch(db_session, price_inr=5000, advance_amount_inr=2000)
    gw = _FakeGateway()
    booking, _, token = await _create_confirmed_booking(
        db_session, batch, seat_count=2, payment_option="ADVANCE", gateway=gw
    )
    assert booking.balance_due_inr == 6000

    bal_order = await create_balance_order(
        db_session, booking_reference=booking.public_reference, gateway=gw, lookup_token=token
    )
    bal_pid = "pay_bal_1"
    gw.payments[bal_pid] = {
        "id": bal_pid,
        "status": "captured",
        "order_id": bal_order.order_id,
        "amount": bal_order.amount_paise,
        "currency": "INR",
    }

    res = await _send_webhook(
        db_session,
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": bal_pid,
                        "order_id": bal_order.order_id,
                        "amount": bal_order.amount_paise,
                        "currency": "INR",
                    }
                }
            },
        },
    )
    assert res["status"] == "processed"

    await db_session.refresh(booking)
    assert booking.balance_due_inr == 0
    assert booking.balance_paid_at is not None
    assert booking.status == BookingStatus.CONFIRMED.value
    first_paid_at = booking.balance_paid_at

    # Subsequent verify must be idempotent and not change balance_paid_at or seats.
    from app.schemas.booking import BalanceVerifyRequest

    verified = await verify_balance_payment(
        db_session,
        booking_reference=booking.public_reference,
        payload=BalanceVerifyRequest(
            razorpay_order_id=bal_order.order_id,
            razorpay_payment_id=bal_pid,
            razorpay_signature=_sign_checkout(bal_order.order_id, bal_pid),
        ),
        gateway=gw,
        lookup_token=token,
    )
    assert verified.balance_due_inr == 0
    await db_session.refresh(booking)
    assert booking.balance_paid_at == first_paid_at
    await db_session.refresh(batch)
    assert (batch.reserved_seats, batch.booked_seats, batch.total_seats) == (0, 2, 10)


@pytest.mark.asyncio
async def test_balance_verify_then_webhook_is_idempotent(
    db_session: AsyncSession,
) -> None:
    _, batch, _ = await _seed_trip_and_batch(db_session, price_inr=5000, advance_amount_inr=2000)
    gw = _FakeGateway()
    booking, _, token = await _create_confirmed_booking(
        db_session, batch, seat_count=1, payment_option="ADVANCE", gateway=gw
    )
    bal_order = await create_balance_order(
        db_session, booking_reference=booking.public_reference, gateway=gw, lookup_token=token
    )
    bal_pid = "pay_bal_2"
    gw.payments[bal_pid] = {
        "id": bal_pid,
        "status": "captured",
        "order_id": bal_order.order_id,
        "amount": bal_order.amount_paise,
        "currency": "INR",
    }
    from app.schemas.booking import BalanceVerifyRequest

    await verify_balance_payment(
        db_session,
        booking_reference=booking.public_reference,
        payload=BalanceVerifyRequest(
            razorpay_order_id=bal_order.order_id,
            razorpay_payment_id=bal_pid,
            razorpay_signature=_sign_checkout(bal_order.order_id, bal_pid),
        ),
        gateway=gw,
        lookup_token=token,
    )
    await db_session.refresh(booking)
    assert booking.balance_due_inr == 0
    first_paid_at = booking.balance_paid_at

    await _send_webhook(
        db_session,
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": bal_pid,
                        "order_id": bal_order.order_id,
                        "amount": bal_order.amount_paise,
                        "currency": "INR",
                    }
                }
            },
        },
    )
    await db_session.refresh(booking)
    assert booking.balance_due_inr == 0
    assert booking.balance_paid_at == first_paid_at
    await db_session.refresh(batch)
    assert (batch.reserved_seats, batch.booked_seats, batch.total_seats) == (0, 1, 10)


@pytest.mark.asyncio
async def test_balance_capture_on_cancelled_or_already_paid_sets_failure_reason(
    db_session: AsyncSession,
) -> None:
    _, batch, _ = await _seed_trip_and_batch(db_session, price_inr=5000, advance_amount_inr=2000)
    gw = _FakeGateway()
    booking, _, token = await _create_confirmed_booking(
        db_session, batch, seat_count=1, payment_option="ADVANCE", gateway=gw
    )
    bal_order = await create_balance_order(
        db_session, booking_reference=booking.public_reference, gateway=gw, lookup_token=token
    )
    booking.status = BookingStatus.CANCELLED.value
    await db_session.commit()

    await _send_webhook(
        db_session,
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_bal_cancelled",
                        "order_id": bal_order.order_id,
                        "amount": bal_order.amount_paise,
                        "currency": "INR",
                    }
                }
            },
        },
    )
    pay = await db_session.scalar(
        select(Payment).where(Payment.provider_order_id == bal_order.order_id)
    )
    assert pay is not None and pay.status == "CAPTURED"
    assert pay.failure_reason == (
        "Balance captured while the booking was CANCELLED; refund required."
    )
    await db_session.refresh(booking)
    assert booking.status == BookingStatus.CANCELLED.value
    assert booking.balance_due_inr == 3000

    # Already collected case
    booking2, _, token2 = await _create_confirmed_booking(
        db_session, batch, seat_count=1, payment_option="ADVANCE", gateway=gw
    )
    bal_order2 = await create_balance_order(
        db_session, booking_reference=booking2.public_reference, gateway=gw, lookup_token=token2
    )
    booking2.balance_due_inr = 0
    booking2.balance_paid_at = datetime.now(UTC)
    await db_session.commit()

    await _send_webhook(
        db_session,
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_bal_dup",
                        "order_id": bal_order2.order_id,
                        "amount": bal_order2.amount_paise,
                        "currency": "INR",
                    }
                }
            },
        },
    )
    pay2 = await db_session.scalar(
        select(Payment).where(Payment.provider_order_id == bal_order2.order_id)
    )
    assert pay2 is not None and pay2.status == "CAPTURED"
    assert pay2.failure_reason == "Balance already collected; refund required."


# --- Point 2: Capture after payment.failed or PENDING ---


@pytest.mark.asyncio
async def test_capture_after_payment_failed_recovers_and_clears_failure_reason(
    db_session: AsyncSession,
) -> None:
    assert BookingStatus.CONFIRMED not in ALLOWED_BOOKING_TRANSITIONS[BookingStatus.PAYMENT_FAILED]
    assert BookingStatus.CONFIRMED not in ALLOWED_BOOKING_TRANSITIONS[BookingStatus.PENDING]

    _, batch, _ = await _seed_trip_and_batch(db_session, total_seats=5, price_inr=3000)
    gw = _FakeGateway()
    created, _ = await create_seat_reservation(
        db_session,
        BookingCreateRequest(
            batch_id=batch.id,
            seat_count=2,
            lead_name="Asha",
            lead_email="asha@example.com",
            lead_phone="+919876543210",
        ),
    )
    token = created.lookup_token or ""
    order = await create_payment_order(
        db_session, booking_reference=created.public_reference, gateway=gw, lookup_token=token
    )
    await _send_webhook(
        db_session,
        {
            "event": "payment.failed",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_fail_1",
                        "order_id": order.order_id,
                        "error_description": "Bank declined",
                    }
                }
            },
        },
    )
    await db_session.refresh(batch)
    assert (batch.reserved_seats, batch.booked_seats) == (0, 0)

    # Customer retries inside the same order and payment.captured arrives.
    res = await _send_webhook(
        db_session,
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_retry_ok",
                        "order_id": order.order_id,
                        "amount": order.amount_paise,
                        "currency": "INR",
                    }
                }
            },
        },
    )
    assert res["status"] == "processed"
    booking = (
        await db_session.execute(
            select(Booking)
            .options(selectinload(Booking.payments), selectinload(Booking.status_history))
            .where(Booking.public_reference == created.public_reference)
        )
    ).scalar_one()
    assert booking.status == BookingStatus.CONFIRMED.value
    assert booking.confirmed_at is not None
    payment = booking.payments[0]
    assert payment.status == "CAPTURED"
    assert payment.failure_reason is None
    assert booking.status_history[-1].from_status == BookingStatus.PAYMENT_FAILED.value
    assert booking.status_history[-1].to_status == BookingStatus.CONFIRMED.value
    await db_session.refresh(batch)
    assert (batch.reserved_seats, batch.booked_seats, batch.total_seats) == (0, 2, 5)


# --- Point 3: Capture on CANCELLED or sold-out booking ---


@pytest.mark.asyncio
async def test_capture_on_cancelled_booking_marks_refund_pending_no_seats(
    db_session: AsyncSession,
) -> None:
    _, batch, _ = await _seed_trip_and_batch(db_session, total_seats=5, price_inr=3000)
    gw = _FakeGateway()
    created, _ = await create_seat_reservation(
        db_session,
        BookingCreateRequest(
            batch_id=batch.id,
            seat_count=2,
            lead_name="Asha",
            lead_email="asha@example.com",
            lead_phone="+919876543210",
        ),
    )
    token = created.lookup_token or ""
    order = await create_payment_order(
        db_session, booking_reference=created.public_reference, gateway=gw, lookup_token=token
    )
    booking = await db_session.scalar(
        select(Booking).where(Booking.public_reference == created.public_reference)
    )
    assert booking is not None
    booking.status = BookingStatus.CANCELLED.value
    batch.reserved_seats = 0
    await db_session.commit()

    res = await _send_webhook(
        db_session,
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_late_cancelled",
                        "order_id": order.order_id,
                        "amount": order.amount_paise,
                        "currency": "INR",
                    }
                }
            },
        },
    )
    assert res["status"] == "processed"
    booking = (
        await db_session.execute(
            select(Booking)
            .options(selectinload(Booking.payments), selectinload(Booking.status_history))
            .where(Booking.id == booking.id)
        )
    ).scalar_one()
    assert booking.status == BookingStatus.REFUND_PENDING.value
    assert booking.confirmed_at is None
    assert booking.payments[0].status == "CAPTURED"
    assert booking.status_history[-1].from_status == BookingStatus.CANCELLED.value
    assert booking.status_history[-1].to_status == BookingStatus.REFUND_PENDING.value
    await db_session.refresh(batch)
    assert (batch.reserved_seats, batch.booked_seats) == (0, 0)


# --- Point 4: Repeat captures never alter status/seats/timestamps ---


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "later_status",
    [
        BookingStatus.REFUND_PENDING.value,
        BookingStatus.PARTIALLY_REFUNDED.value,
        BookingStatus.REFUNDED.value,
        BookingStatus.COMPLETED.value,
    ],
)
async def test_repeat_capture_does_not_alter_booking(
    db_session: AsyncSession, later_status: str
) -> None:
    _, batch, _ = await _seed_trip_and_batch(db_session, total_seats=5, price_inr=3000)
    gw = _FakeGateway()
    booking, payment, token = await _create_confirmed_booking(
        db_session, batch, seat_count=2, gateway=gw
    )
    booking.status = later_status
    orig_confirmed = booking.confirmed_at
    orig_captured = payment.captured_at
    await db_session.commit()

    # Replayed webhook with a brand-new event id.
    await _send_webhook(
        db_session,
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": payment.provider_payment_id,
                        "order_id": payment.provider_order_id,
                        "amount": payment.amount_paise,
                        "currency": "INR",
                    }
                }
            },
        },
        event_id=f"evt_replay_{uuid.uuid4().hex}",
    )
    # Repeated verify call.
    await verify_payment_callback(
        db_session,
        payload=PaymentVerifyRequest(
            booking_reference=booking.public_reference,
            razorpay_order_id=payment.provider_order_id,
            razorpay_payment_id=payment.provider_payment_id or "",
            razorpay_signature=_sign_checkout(
                payment.provider_order_id, payment.provider_payment_id or ""
            ),
        ),
        gateway=gw,
        lookup_token=token,
    )
    await db_session.refresh(booking)
    await db_session.refresh(payment)
    await db_session.refresh(batch)
    assert booking.status == later_status
    assert _as_utc(booking.confirmed_at) == _as_utc(orig_confirmed)
    assert _as_utc(payment.captured_at) == _as_utc(orig_captured)
    assert (batch.reserved_seats, batch.booked_seats) == (0, 2)


# --- Point 5: Retry after PAYMENT_FAILED re-holds seats ---


@pytest.mark.asyncio
async def test_retry_order_after_payment_failed_reholds_seats(db_session: AsyncSession) -> None:
    _, batch, _ = await _seed_trip_and_batch(db_session, total_seats=3, price_inr=3000)
    gw = _FakeGateway()
    created, _ = await create_seat_reservation(
        db_session,
        BookingCreateRequest(
            batch_id=batch.id,
            seat_count=2,
            lead_name="Asha",
            lead_email="asha@example.com",
            lead_phone="+919876543210",
        ),
    )
    token = created.lookup_token or ""
    order = await create_payment_order(
        db_session, booking_reference=created.public_reference, gateway=gw, lookup_token=token
    )
    await _send_webhook(
        db_session,
        {
            "event": "payment.failed",
            "payload": {"payment": {"entity": {"id": "pay_f1", "order_id": order.order_id}}},
        },
    )
    await db_session.refresh(batch)
    assert batch.reserved_seats == 0

    # Gateway failure must not commit re-held seats.
    gw_fail = _FakeGateway(fail_order=True)
    with pytest.raises(RuntimeError):
        await create_payment_order(
            db_session,
            booking_reference=created.public_reference,
            gateway=gw_fail,
            lookup_token=token,
        )
    await db_session.refresh(batch)
    assert batch.reserved_seats == 0

    # Succeeding retry re-holds the 2 seats and sets a fresh reserved_until.
    retry_order = await create_payment_order(
        db_session, booking_reference=created.public_reference, gateway=gw, lookup_token=token
    )
    assert retry_order.order_id != order.order_id
    await db_session.refresh(batch)
    assert (batch.reserved_seats, batch.booked_seats) == (2, 0)

    # Second booking takes 1 remaining seat -> batch full.
    await create_seat_reservation(
        db_session,
        BookingCreateRequest(
            batch_id=batch.id,
            seat_count=1,
            lead_name="Other",
            lead_email="other@example.com",
            lead_phone="+919876543299",
        ),
    )
    await db_session.refresh(batch)
    assert (batch.reserved_seats, batch.booked_seats, batch.status) == (3, 0, "FULL")


@pytest.mark.asyncio
async def test_retry_order_after_payment_failed_refused_when_full(
    db_session: AsyncSession,
) -> None:
    _, batch, _ = await _seed_trip_and_batch(db_session, total_seats=2, price_inr=3000)
    gw = _FakeGateway()
    created, _ = await create_seat_reservation(
        db_session,
        BookingCreateRequest(
            batch_id=batch.id,
            seat_count=2,
            lead_name="Asha",
            lead_email="asha@example.com",
            lead_phone="+919876543210",
        ),
    )
    token = created.lookup_token or ""
    order = await create_payment_order(
        db_session, booking_reference=created.public_reference, gateway=gw, lookup_token=token
    )
    await _send_webhook(
        db_session,
        {
            "event": "payment.failed",
            "payload": {"payment": {"entity": {"id": "pay_f2", "order_id": order.order_id}}},
        },
    )
    # Another customer takes the 2 seats.
    await create_seat_reservation(
        db_session,
        BookingCreateRequest(
            batch_id=batch.id,
            seat_count=2,
            lead_name="Binu",
            lead_email="binu@example.com",
            lead_phone="+919876543211",
        ),
    )
    with pytest.raises(ConflictError):
        await create_payment_order(
            db_session, booking_reference=created.public_reference, gateway=gw, lookup_token=token
        )


# --- Point 6: AUTHORIZED payment blocks second order ---


@pytest.mark.asyncio
async def test_authorized_payment_blocks_second_order(db_session: AsyncSession) -> None:
    msg = "Your payment is being processed. Please check again in a few minutes."
    _, batch, _ = await _seed_trip_and_batch(
        db_session,
        price_inr=5000,
        advance_amount_inr=2000,
        gear_items=[{"id": "pole", "name": "Trekking Pole", "rent_price_inr": 200}],
    )
    gw = _FakeGateway()
    created, _ = await create_seat_reservation(
        db_session,
        BookingCreateRequest(
            batch_id=batch.id,
            seat_count=1,
            lead_name="Asha",
            lead_email="asha@example.com",
            lead_phone="+919876543210",
            payment_option="ADVANCE",
        ),
    )
    token = created.lookup_token or ""
    order = await create_payment_order(
        db_session, booking_reference=created.public_reference, gateway=gw, lookup_token=token
    )
    pay = await db_session.scalar(
        select(Payment).where(Payment.provider_order_id == order.order_id)
    )
    assert pay is not None
    pay.status = "AUTHORIZED"
    await db_session.commit()

    with pytest.raises(ConflictError, match=msg):
        await create_payment_order(
            db_session, booking_reference=created.public_reference, gateway=gw, lookup_token=token
        )

    # Confirm it, then check balance order & addon order.
    pay.status = "CREATED"
    await db_session.commit()
    gw.payments["pay_ok"] = {
        "id": "pay_ok",
        "status": "captured",
        "order_id": order.order_id,
        "amount": order.amount_paise,
        "currency": "INR",
    }
    await verify_payment_callback(
        db_session,
        payload=PaymentVerifyRequest(
            booking_reference=created.public_reference,
            razorpay_order_id=order.order_id,
            razorpay_payment_id="pay_ok",
            razorpay_signature=_sign_checkout(order.order_id, "pay_ok"),
        ),
        gateway=gw,
        lookup_token=token,
    )

    bal = await create_balance_order(
        db_session, booking_reference=created.public_reference, gateway=gw, lookup_token=token
    )
    bal_pay = await db_session.scalar(
        select(Payment).where(Payment.provider_order_id == bal.order_id)
    )
    assert bal_pay is not None
    bal_pay.status = "AUTHORIZED"
    await db_session.commit()
    with pytest.raises(ConflictError, match=msg):
        await create_balance_order(
            db_session, booking_reference=created.public_reference, gateway=gw, lookup_token=token
        )

    addon = await addons_service.create_addon_order(
        db_session,
        booking_reference=created.public_reference,
        payload=AddonOrderRequest(items=[{"item_id": "pole", "mode": "RENT", "quantity": 1}]),
        gateway=gw,
        lookup_token=token,
    )
    addon_pay = await db_session.scalar(
        select(Payment).where(Payment.provider_order_id == addon.order_id)
    )
    assert addon_pay is not None
    addon_pay.status = "AUTHORIZED"
    await db_session.commit()
    with pytest.raises(ConflictError, match=msg):
        await addons_service.create_addon_order(
            db_session,
            booking_reference=created.public_reference,
            payload=AddonOrderRequest(items=[{"item_id": "pole", "mode": "RENT", "quantity": 1}]),
            gateway=gw,
            lookup_token=token,
        )


# --- Point 7 & 8: refund.failed restoration & point 3 admin refund ---


@pytest.mark.asyncio
async def test_refund_failed_restores_booking_status(db_session: AsyncSession) -> None:
    _, batch, admin = await _seed_trip_and_batch(db_session, total_seats=5, price_inr=3000)
    gw = _FakeGateway()
    booking, payment, _ = await _create_confirmed_booking(
        db_session, batch, seat_count=2, gateway=gw
    )
    rf = await initiate_admin_refund(
        db_session,
        booking_id=booking.id,
        payload=RefundCreateRequest(reason="Customer cancelled"),
        admin=admin,
        gateway=gw,
        idempotency_key="refund-test-1",
    )
    await _send_webhook(
        db_session,
        {
            "event": "refund.failed",
            "payload": {
                "refund": {
                    "entity": {
                        "id": rf.provider_refund_id,
                        "payment_id": payment.provider_payment_id,
                    }
                }
            },
        },
    )
    await db_session.refresh(booking)
    assert booking.status == BookingStatus.CONFIRMED.value
    await db_session.refresh(batch)
    assert (batch.reserved_seats, batch.booked_seats) == (0, 2)


@pytest.mark.asyncio
async def test_point_3_refund_stays_pending_on_failure_and_does_not_decrement_seats_on_success(
    db_session: AsyncSession,
) -> None:
    _, batch, admin = await _seed_trip_and_batch(db_session, total_seats=5, price_inr=3000)
    gw = _FakeGateway()
    # Other valid booking holds 1 booked seat.
    await _create_confirmed_booking(db_session, batch, seat_count=1, gateway=gw)

    # Point 3 booking: cancelled before late capture -> REFUND_PENDING, confirmed_at=None
    created, _ = await create_seat_reservation(
        db_session,
        BookingCreateRequest(
            batch_id=batch.id,
            seat_count=2,
            lead_name="Late",
            lead_email="late@example.com",
            lead_phone="+919876543222",
        ),
    )
    order = await create_payment_order(
        db_session,
        booking_reference=created.public_reference,
        gateway=gw,
        lookup_token=created.lookup_token or "",
    )
    late_booking = await db_session.scalar(
        select(Booking).where(Booking.public_reference == created.public_reference)
    )
    assert late_booking is not None
    late_booking.status = BookingStatus.CANCELLED.value
    batch.reserved_seats = 0
    await db_session.commit()

    await _send_webhook(
        db_session,
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_pt3",
                        "order_id": order.order_id,
                        "amount": order.amount_paise,
                        "currency": "INR",
                    }
                }
            },
        },
    )
    await db_session.refresh(late_booking)
    assert late_booking.status == BookingStatus.REFUND_PENDING.value
    assert late_booking.confirmed_at is None

    # Admin initiates refund on point 3 booking.
    rf = await initiate_admin_refund(
        db_session,
        booking_id=late_booking.id,
        payload=RefundCreateRequest(reason="Late capture refund"),
        admin=admin,
        gateway=gw,
        idempotency_key="refund-test-2",
    )
    # refund.failed keeps REFUND_PENDING because confirmed_at is None.
    await _send_webhook(
        db_session,
        {
            "event": "refund.failed",
            "payload": {
                "refund": {
                    "entity": {"id": rf.provider_refund_id, "payment_id": "pay_pt3"}
                }
            },
        },
    )
    await db_session.refresh(late_booking)
    assert late_booking.status == BookingStatus.REFUND_PENDING.value

    # Retry refund and process it -> REFUNDED without decrementing the other booking's seat.
    rf2 = await initiate_admin_refund(
        db_session,
        booking_id=late_booking.id,
        payload=RefundCreateRequest(reason="Late capture refund retry"),
        admin=admin,
        gateway=gw,
        idempotency_key="refund-test-3",
    )
    await _send_webhook(
        db_session,
        {
            "event": "refund.processed",
            "payload": {
                "refund": {
                    "entity": {
                        "id": rf2.provider_refund_id,
                        "payment_id": "pay_pt3",
                        "amount": order.amount_paise,
                    }
                }
            },
        },
    )
    await db_session.refresh(late_booking)
    await db_session.refresh(batch)
    assert late_booking.status == BookingStatus.REFUNDED.value
    assert (batch.reserved_seats, batch.booked_seats) == (0, 1)


# --- Point 9: Refund totals across booking + balance payments ---


@pytest.mark.asyncio
async def test_advance_plus_balance_refund_only_marks_refunded_when_both_refunded(
    db_session: AsyncSession,
) -> None:
    _, batch, admin = await _seed_trip_and_batch(
        db_session, total_seats=5, price_inr=5000, advance_amount_inr=2000
    )
    gw = _FakeGateway()
    booking, adv_pay, token = await _create_confirmed_booking(
        db_session, batch, seat_count=1, payment_option="ADVANCE", gateway=gw
    )
    bal_order = await create_balance_order(
        db_session, booking_reference=booking.public_reference, gateway=gw, lookup_token=token
    )
    await _send_webhook(
        db_session,
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_bal_r9",
                        "order_id": bal_order.order_id,
                        "amount": bal_order.amount_paise,
                        "currency": "INR",
                    }
                }
            },
        },
    )
    bal_pay = await db_session.scalar(
        select(Payment).where(Payment.provider_order_id == bal_order.order_id)
    )
    assert bal_pay is not None

    # Refund advance only -> PARTIALLY_REFUNDED, seat still booked.
    rf_adv = await initiate_admin_refund(
        db_session,
        booking_id=booking.id,
        payload=RefundCreateRequest(reason="Advance refund"),
        admin=admin,
        gateway=gw,
        idempotency_key="refund-test-4",
    )
    await _send_webhook(
        db_session,
        {
            "event": "refund.processed",
            "payload": {
                "refund": {
                    "entity": {
                        "id": rf_adv.provider_refund_id,
                        "payment_id": adv_pay.provider_payment_id,
                        "amount": adv_pay.amount_paise,
                    }
                }
            },
        },
    )
    await db_session.refresh(booking)
    await db_session.refresh(batch)
    assert booking.status == BookingStatus.PARTIALLY_REFUNDED.value
    assert batch.booked_seats == 1

    # Refund balance via payment_id -> REFUNDED, seat released.
    rf_bal = await initiate_admin_refund(
        db_session,
        booking_id=booking.id,
        payload=RefundCreateRequest(reason="Balance refund", payment_id=bal_pay.id),
        admin=admin,
        gateway=gw,
        idempotency_key="refund-test-5",
    )
    await _send_webhook(
        db_session,
        {
            "event": "refund.processed",
            "payload": {
                "refund": {
                    "entity": {
                        "id": rf_bal.provider_refund_id,
                        "payment_id": bal_pay.provider_payment_id,
                        "amount": bal_pay.amount_paise,
                    }
                }
            },
        },
    )
    await db_session.refresh(booking)
    await db_session.refresh(batch)
    assert booking.status == BookingStatus.REFUNDED.value
    assert batch.booked_seats == 0


# --- Point 10: Late refund.failed & repeated refund.processed ---


@pytest.mark.asyncio
async def test_late_refund_failed_ignored_and_repeat_processed_noop(
    db_session: AsyncSession,
) -> None:
    _, batch, admin = await _seed_trip_and_batch(db_session, total_seats=5, price_inr=3000)
    gw = _FakeGateway()
    booking, payment, _ = await _create_confirmed_booking(
        db_session, batch, seat_count=1, gateway=gw
    )
    rf = await initiate_admin_refund(
        db_session,
        booking_id=booking.id,
        payload=RefundCreateRequest(reason="Cancel"),
        admin=admin,
        gateway=gw,
        idempotency_key="refund-test-6",
    )
    await _send_webhook(
        db_session,
        {
            "event": "refund.processed",
            "payload": {
                "refund": {
                    "entity": {
                        "id": rf.provider_refund_id,
                        "payment_id": payment.provider_payment_id,
                        "amount": payment.amount_paise,
                    }
                }
            },
        },
    )
    refund_row = await db_session.scalar(
        select(Refund).where(Refund.provider_refund_id == rf.provider_refund_id)
    )
    assert refund_row is not None and refund_row.status == "PROCESSED"
    first_processed_at = refund_row.processed_at

    # Late refund.failed must be ignored.
    res_fail = await _send_webhook(
        db_session,
        {
            "event": "refund.failed",
            "payload": {
                "refund": {
                    "entity": {
                        "id": rf.provider_refund_id,
                        "payment_id": payment.provider_payment_id,
                    }
                }
            },
        },
    )
    assert res_fail["status"] == "ignored"
    await db_session.refresh(refund_row)
    assert refund_row.status == "PROCESSED"

    # Repeated refund.processed must not alter processed_at or seats.
    res_dup = await _send_webhook(
        db_session,
        {
            "event": "refund.processed",
            "payload": {
                "refund": {
                    "entity": {
                        "id": rf.provider_refund_id,
                        "payment_id": payment.provider_payment_id,
                        "amount": payment.amount_paise,
                    }
                }
            },
        },
    )
    assert res_dup["status"] == "ignored"
    await db_session.refresh(refund_row)
    assert _as_utc(refund_row.processed_at) == _as_utc(first_processed_at)


# --- Point 11: release_expired_reservations ---


@pytest.mark.asyncio
async def test_release_expired_reservations_releases_stale_holds(
    db_session: AsyncSession,
) -> None:
    _, batch, _ = await _seed_trip_and_batch(db_session, total_seats=5, price_inr=3000)
    created, _ = await create_seat_reservation(
        db_session,
        BookingCreateRequest(
            batch_id=batch.id,
            seat_count=2,
            lead_name="Asha",
            lead_email="asha@example.com",
            lead_phone="+919876543210",
        ),
    )
    booking = await db_session.scalar(
        select(Booking).where(Booking.public_reference == created.public_reference)
    )
    assert booking is not None
    booking.reserved_until = datetime.now(UTC) - timedelta(minutes=1)
    await db_session.commit()

    count = await release_expired_reservations(db_session)
    assert count == 1
    await db_session.refresh(batch)
    assert (batch.reserved_seats, batch.booked_seats) == (0, 0)


# --- Point 12: Idempotency replay checks email and phone ---


@pytest.mark.asyncio
async def test_idempotent_replay_checks_email_and_phone(db_session: AsyncSession) -> None:
    _, batch, _ = await _seed_trip_and_batch(db_session, total_seats=5, price_inr=3000)
    base_payload = BookingCreateRequest(
        batch_id=batch.id,
        seat_count=1,
        lead_name="Asha",
        lead_email="Asha@Example.com",
        lead_phone="+919876543210",
    )
    first, created = await create_seat_reservation(
        db_session, base_payload, idempotency_key="idem-key-1"
    )
    assert created is True

    # Case-insensitive email match replays cleanly.
    replay_payload = base_payload.model_copy(update={"lead_email": "asha@example.com"})
    second, created2 = await create_seat_reservation(
        db_session, replay_payload, idempotency_key="idem-key-1"
    )
    assert created2 is False
    assert second.public_reference == first.public_reference

    # Different email -> ConflictError
    with pytest.raises(ConflictError):
        await create_seat_reservation(
            db_session,
            base_payload.model_copy(update={"lead_email": "other@example.com"}),
            idempotency_key="idem-key-1",
        )

    # Different phone -> ConflictError
    with pytest.raises(ConflictError):
        await create_seat_reservation(
            db_session,
            base_payload.model_copy(update={"lead_phone": "+919876543299"}),
            idempotency_key="idem-key-1",
        )


# --- Point 13: today_ist() instead of date.today() ---


@pytest.mark.asyncio
async def test_today_ist_used_for_departure_cutoffs(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Batch starts today in UTC, which is "today" in IST when mocked to start_date.
    _, batch, _ = await _seed_trip_and_batch(
        db_session,
        start_offset_days=1,
        gear_items=[{"id": "pole", "name": "Pole", "rent_price_inr": 100}],
    )
    gw = _FakeGateway()
    booking, _, token = await _create_confirmed_booking(
        db_session, batch, seat_count=1, gateway=gw
    )
    # Force IST today == batch.start_date (ahead of UTC date.today()).
    monkeypatch.setattr(addons_service, "today_ist", lambda: batch.start_date, raising=False)
    monkeypatch.setattr(booking_service, "today_ist", lambda: batch.start_date, raising=False)

    with pytest.raises(ConflictError, match="started"):
        await addons_service.create_addon_order(
            db_session,
            booking_reference=booking.public_reference,
            payload=AddonOrderRequest(items=[{"item_id": "pole", "mode": "RENT", "quantity": 1}]),
            gateway=gw,
            lookup_token=token,
        )


# --- Point 14: CORS allows Idempotency-Key ---


@pytest.mark.asyncio
async def test_cors_allows_idempotency_key(client: AsyncClient) -> None:
    settings = get_settings()
    origin = settings.cors_origins[0] if settings.cors_origins else "http://localhost:5173"
    resp = await client.options(
        "/api/public/bookings",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "Idempotency-Key",
        },
    )
    allow_headers = resp.headers.get("access-control-allow-headers", "")
    assert "idempotency-key" in allow_headers.lower()


# --- Point 15: Traveler ordering survives updates & safety profile writes to position 0 ---


@pytest.mark.asyncio
async def test_traveler_order_persists_and_safety_profile_targets_first(
    db_session: AsyncSession,
) -> None:
    _, batch, _ = await _seed_trip_and_batch(db_session, total_seats=5, price_inr=3000)
    gw = _FakeGateway()
    booking, _, token = await _create_confirmed_booking(
        db_session, batch, seat_count=2, gateway=gw
    )
    first_id, second_id = booking.travelers[0].id, booking.travelers[1].id
    assert [t.position for t in booking.travelers] == [0, 1]

    # Update second traveller first, then reload; order must stay [first, second].
    await update_safety_profile(
        db_session,
        booking.public_reference,
        SafetyProfileUpdateRequest(
            emergency_contact_name="Emergency Lead",
            emergency_contact_phone="+919800000001",
            emergency_contact_relationship="Parent",
            blood_group="O+",
            medical_notes="Asthma inhaler",
            waiver_accepted=True,
            travelers=[
                SafetyProfileTravelerUpdate(
                    traveler_id=second_id, full_name="Binu Updated", age=29
                ),
                SafetyProfileTravelerUpdate(traveler_id=first_id, full_name="Asha Menon", age=26),
            ],
        ),
        email=None,
        lookup_token=token,
        client_ip="127.0.0.1",
    )
    reloaded = (
        await db_session.execute(
            select(Booking)
            .options(selectinload(Booking.travelers))
            .where(Booking.id == booking.id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    assert [t.id for t in reloaded.travelers] == [first_id, second_id]
    assert reloaded.travelers[0].medical_notes == "Asthma inhaler"
    assert reloaded.travelers[1].medical_notes is None
    # The second traveller may have someone else to call, so nothing is copied to them.
    assert reloaded.travelers[0].emergency_contact_relationship == "Parent"
    assert reloaded.travelers[1].has_emergency_contact is False


# --- Booking verify-then-webhook & webhook-then-verify seat totals ---


@pytest.mark.asyncio
async def test_booking_webhook_then_verify_seat_totals(db_session: AsyncSession) -> None:
    _, batch, _ = await _seed_trip_and_batch(db_session, total_seats=6, price_inr=3000)
    gw = _FakeGateway()
    created, _ = await create_seat_reservation(
        db_session,
        BookingCreateRequest(
            batch_id=batch.id,
            seat_count=2,
            lead_name="Asha",
            lead_email="asha@example.com",
            lead_phone="+919876543210",
        ),
    )
    token = created.lookup_token or ""
    order = await create_payment_order(
        db_session, booking_reference=created.public_reference, gateway=gw, lookup_token=token
    )
    pid = "pay_bwv_1"
    gw.payments[pid] = {
        "id": pid,
        "status": "captured",
        "order_id": order.order_id,
        "amount": order.amount_paise,
        "currency": "INR",
    }
    await _send_webhook(
        db_session,
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": pid,
                        "order_id": order.order_id,
                        "amount": order.amount_paise,
                        "currency": "INR",
                    }
                }
            },
        },
    )
    await db_session.refresh(batch)
    assert (batch.reserved_seats, batch.booked_seats, batch.total_seats) == (0, 2, 6)

    verify_res = await verify_payment_callback(
        db_session,
        payload=PaymentVerifyRequest(
            booking_reference=created.public_reference,
            razorpay_order_id=order.order_id,
            razorpay_payment_id=pid,
            razorpay_signature=_sign_checkout(order.order_id, pid),
        ),
        gateway=gw,
        lookup_token=token,
    )
    assert verify_res.booking_status == BookingStatus.CONFIRMED.value
    await db_session.refresh(batch)
    assert (batch.reserved_seats, batch.booked_seats, batch.total_seats) == (0, 2, 6)


@pytest.mark.asyncio
async def test_reused_order_after_payment_failed_keeps_the_new_hold(
    db_session: AsyncSession,
) -> None:
    _, batch, _ = await _seed_trip_and_batch(db_session, total_seats=3, price_inr=3000)
    gw = _FakeGateway()
    created, _ = await create_seat_reservation(
        db_session,
        BookingCreateRequest(
            batch_id=batch.id,
            seat_count=2,
            lead_name="Asha",
            lead_email="asha@example.com",
            lead_phone="+919876543210",
        ),
    )
    token = created.lookup_token or ""
    ref = created.public_reference
    first = await create_payment_order(
        db_session, booking_reference=ref, gateway=gw, lookup_token=token
    )
    await _send_webhook(
        db_session,
        {
            "event": "payment.failed",
            "payload": {"payment": {"entity": {"id": "pay_f1", "order_id": first.order_id}}},
        },
    )
    second = await create_payment_order(
        db_session, booking_reference=ref, gateway=gw, lookup_token=token
    )
    # A late failure event for the first order drops the hold while the second order is open.
    await _send_webhook(
        db_session,
        {
            "event": "payment.failed",
            "payload": {"payment": {"entity": {"id": "pay_f2", "order_id": first.order_id}}},
        },
    )
    again = await create_payment_order(
        db_session, booking_reference=ref, gateway=gw, lookup_token=token
    )
    assert again.order_id == second.order_id
    await db_session.rollback()  # Only committed work may survive.
    await db_session.refresh(batch)
    assert (batch.reserved_seats, batch.booked_seats) == (2, 0)
    booking = await db_session.scalar(select(Booking).where(Booking.public_reference == ref))
    assert booking is not None
    await db_session.refresh(booking)
    assert booking.status == BookingStatus.PAYMENT_PENDING.value


@pytest.mark.parametrize("status", ["CONFIRMED", "COMPLETED", "PARTIALLY_REFUNDED", "CANCELLED"])
@pytest.mark.asyncio
async def test_duplicate_order_capture_is_flagged_and_changes_nothing_else(
    db_session: AsyncSession, status: str
) -> None:
    _, batch, _ = await _seed_trip_and_batch(db_session, total_seats=5, price_inr=3000)
    gw = _FakeGateway()
    created, _ = await create_seat_reservation(
        db_session,
        BookingCreateRequest(
            batch_id=batch.id,
            seat_count=2,
            lead_name="Asha",
            lead_email="asha@example.com",
            lead_phone="+919876543210",
        ),
    )
    order = await create_payment_order(
        db_session,
        booking_reference=created.public_reference,
        gateway=gw,
        lookup_token=created.lookup_token,
    )
    booking = await db_session.scalar(
        select(Booking).where(Booking.public_reference == created.public_reference)
    )
    assert booking is not None
    duplicate = Payment(
        booking_id=booking.id,
        provider="razorpay",
        provider_order_id="order_dup",
        amount_paise=order.amount_paise,
        currency="INR",
        status="CREATED",
    )
    db_session.add(duplicate)
    await db_session.commit()

    def captured(order_id: str, payment_id: str) -> dict[str, Any]:
        entity = {
            "id": payment_id,
            "order_id": order_id,
            "amount": order.amount_paise,
            "currency": "INR",
        }
        return {"event": "payment.captured", "payload": {"payment": {"entity": entity}}}

    await _send_webhook(db_session, captured(order.order_id, "pay_1"))
    await db_session.refresh(booking)
    booking.status = status
    await db_session.commit()
    await db_session.refresh(batch)
    seats = (batch.reserved_seats, batch.booked_seats)

    result = await _send_webhook(db_session, captured("order_dup", "pay_2"))
    assert result["status"] == "processed"
    await db_session.refresh(booking)
    await db_session.refresh(duplicate)
    await db_session.refresh(batch)
    assert booking.status == status
    assert duplicate.status == "CAPTURED"
    assert "refund required" in (duplicate.failure_reason or "")
    assert (batch.reserved_seats, batch.booked_seats) == seats
