import hashlib
import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import case, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import today_ist
from app.core.config import get_settings
from app.core.exceptions import AppError, ConflictError, NotFoundError, UnauthorizedError
from app.integrations.razorpay.client import (
    RazorpayGateway,
    RefundRejectedError,
    checkout_key_id,
    verify_razorpay_payment_signature,
    verify_razorpay_webhook_signature,
)
from app.models import (
    TRAVELLING_STATUSES,
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    BookingStatus,
    BookingStatusHistory,
    Payment,
    PaymentPurpose,
    Refund,
    WebhookEvent,
)
from app.models.batch import BOOKING_CLOSED_MESSAGE, is_batch_booking_closed
from app.schemas.booking import BalanceVerifyRequest, BookingReservationResponse
from app.schemas.payment import (
    PaymentOrderResponse,
    PaymentVerifyRequest,
    PaymentVerifyResponse,
    RefundCreateRequest,
    RefundResponse,
    WebhookProcessResponse,
)
from app.services.addons import handle_addon_webhook_capture, handle_addon_webhook_failure
from app.services.booking import (
    _as_utc,
    _is_authorized_for_booking,
    _load_booking_with_relations,
    _map_booking_response,
    _release_batch_reserved_seats,
    release_expired_reservations,
    transition_booking_status,
)
from app.services.cancellations import refundable_for_cancellation
from app.services.pauses import ensure_online_payments_open
from app.services.refund_settlement import (
    allocated_refund_paise,
    cash_left_paise,
    refunds_everything,
    restore_after_failed_refund,
    settle_processed_refund,
)
from app.services.split_payments import (
    absorb_balance_drop,
    apply_captured_share_payment,
    has_active_split,
    split_active_error,
)

_BALANCE_APPLY_STATUSES = {
    BookingStatus.CONFIRMED.value,
    BookingStatus.COMPLETED.value,
    BookingStatus.PARTIALLY_REFUNDED.value,
}
_AUTHORIZED_CONFLICT_MSG = "Your payment is being processed. Please check again in a few minutes."


def apply_captured_balance(
    *,
    payment: Payment,
    booking: Booking,
    provider_payment_id: str | None,
    fee_paise: int = 0,
    tax_paise: int = 0,
) -> None:
    """Idempotently record a captured BALANCE payment and clear balance_due_inr when valid.

    Never changes booking.status or batch seat counts.
    """
    if payment.status == "CAPTURED":
        return

    now = datetime.now(UTC)
    payment.status = "CAPTURED"
    if provider_payment_id:
        payment.provider_payment_id = provider_payment_id
    payment.fee_paise = max(0, fee_paise)
    payment.tax_paise = max(0, tax_paise)
    payment.captured_at = payment.captured_at or now

    if booking.status not in _BALANCE_APPLY_STATUSES:
        payment.failure_reason = (
            f"Balance captured while the booking was {booking.status}; refund required."
        )
        return
    if booking.balance_due_inr <= 0:
        payment.failure_reason = "Balance already collected; refund required."
        return

    # The balance can drop after the order was made (part paid offline, travellers cancelled).
    extra_paise = payment.amount_paise - booking.balance_due_inr * 100
    payment.failure_reason = (
        f"Paid ₹{extra_paise / 100:,.2f} more than the balance; refund required."
        if extra_paise > 0
        else None
    )
    booking.balance_due_inr = max(0, booking.balance_due_inr - payment.amount_paise // 100)
    if booking.balance_due_inr == 0:
        booking.balance_paid_at = now


async def _confirm_captured_payment(
    db: AsyncSession,
    *,
    payment: Payment,
    booking: Booking,
    provider_payment_id: str | None,
    fee_paise: int = 0,
    tax_paise: int = 0,
    actor_type: str,
    reason: str,
) -> None:
    """Confirm a booking after server/webhook-verified payment capture."""
    if payment.status == "CAPTURED":
        return

    now = datetime.now(UTC)
    payment.status = "CAPTURED"
    if provider_payment_id:
        payment.provider_payment_id = provider_payment_id
    payment.fee_paise = max(0, fee_paise)
    payment.tax_paise = max(0, tax_paise)
    payment.captured_at = payment.captured_at or now

    amount_inr = payment.amount_paise // 100
    if (
        booking.status == BookingStatus.CONFIRMED.value
        and booking.upfront_amount_inr == 0
        and booking.balance_due_inr >= amount_inr
        and booking.balance_due_inr == booking.total_amount_inr
    ):
        # Staff confirmed the hold by hand before this payment arrived: count it.
        payment.failure_reason = None
        booking.upfront_amount_inr = amount_inr
        booking.balance_due_inr -= amount_inr
        if booking.balance_due_inr == 0:
            booking.balance_paid_at = now
        await absorb_balance_drop(db, booking, payment, amount_inr)
        return

    if booking.confirmed_at is not None or booking.status == BookingStatus.CONFIRMED.value:
        # The booking was already paid through another order: keep the money visible as a
        # refund to make, and leave its status and seats alone whatever happened since.
        payment.failure_reason = (
            f"Duplicate payment captured while the booking was {booking.status}; refund required."
        )
        return

    batch_res = await db.execute(
        select(Batch).where(Batch.id == booking.batch_id).with_for_update()
    )
    batch = batch_res.scalar_one_or_none()
    if batch is None:
        raise NotFoundError("Associated batch not found.")

    from_status = booking.status

    if from_status in {
        BookingStatus.RESERVED.value,
        BookingStatus.PAYMENT_PENDING.value,
    }:
        # Convert held reserved seats into confirmed booked seats atomically.
        decremented = case(
            (batch.reserved_seats >= booking.seat_count, Batch.reserved_seats - booking.seat_count),
            else_=0,
        )
        await db.execute(
            update(Batch)
            .where(Batch.id == batch.id)
            .values(
                reserved_seats=decremented,
                booked_seats=Batch.booked_seats + booking.seat_count,
                status=case(
                    (
                        Batch.booked_seats + booking.seat_count + decremented + Batch.blocked_seats
                        >= Batch.total_seats,
                        "FULL",
                    ),
                    else_=Batch.status,
                ),
            )
        )
    elif from_status in {
        BookingStatus.EXPIRED.value,
        BookingStatus.PAYMENT_FAILED.value,
        BookingStatus.PENDING.value,
    }:
        # Delayed capture recovery: only allocate if capacity remains; otherwise flag refund.
        upd = await db.execute(
            update(Batch)
            .where(
                Batch.id == batch.id,
                Batch.booked_seats + Batch.reserved_seats + Batch.blocked_seats + booking.seat_count
                <= Batch.total_seats,
            )
            .values(
                booked_seats=Batch.booked_seats + booking.seat_count,
                status=case(
                    (
                        Batch.booked_seats
                        + Batch.reserved_seats
                        + Batch.blocked_seats
                        + booking.seat_count
                        >= Batch.total_seats,
                        "FULL",
                    ),
                    else_=Batch.status,
                ),
            )
            .returning(Batch.id)
        )
        if upd.first() is None:
            note = (
                f"Payment captured while booking was {from_status} and batch sold out; "
                "refund required."
            )
            booking.status = BookingStatus.REFUND_PENDING.value
            booking.notes = note
            booking.status_history.append(
                BookingStatusHistory(
                    from_status=from_status,
                    to_status=BookingStatus.REFUND_PENDING.value,
                    reason=note,
                    actor_type=actor_type,
                )
            )
            return
    else:
        note = f"Payment captured while booking was {from_status}; refund required."
        booking.status = BookingStatus.REFUND_PENDING.value
        booking.notes = note
        booking.status_history.append(
            BookingStatusHistory(
                from_status=from_status,
                to_status=BookingStatus.REFUND_PENDING.value,
                reason=note,
                actor_type=actor_type,
            )
        )
        return

    payment.failure_reason = None
    booking.confirmed_at = now
    from app.services.booking import ensure_squad_referral_code

    await ensure_squad_referral_code(db, booking)
    if from_status in {
        BookingStatus.EXPIRED.value,
        BookingStatus.PAYMENT_FAILED.value,
        BookingStatus.PENDING.value,
    }:
        # Transition cleanly without widening ALLOWED_BOOKING_TRANSITIONS for other callers.
        booking.status = BookingStatus.CONFIRMED.value
        booking.status_history.append(
            BookingStatusHistory(
                from_status=from_status,
                to_status=BookingStatus.CONFIRMED.value,
                reason=f"{reason} (recovered {from_status} booking with available capacity)",
                actor_type=actor_type,
            )
        )
    else:
        transition_booking_status(
            booking,
            BookingStatus.CONFIRMED,
            reason=reason,
            actor_type=actor_type,
        )


async def create_payment_order(
    db: AsyncSession,
    *,
    booking_reference: str,
    gateway: RazorpayGateway,
    email: str | None = None,
    lookup_token: str | None = None,
) -> PaymentOrderResponse:
    """Create (or reuse) a backend Razorpay payment order for an authorized booking."""
    await ensure_online_payments_open(db)
    settings = get_settings()
    booking_res = await db.execute(
        select(Booking)
        .options(selectinload(Booking.payments), selectinload(Booking.status_history))
        .where(Booking.public_reference == booking_reference.strip().upper())
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    booking = booking_res.scalar_one_or_none()
    if booking is None or not _is_authorized_for_booking(
        booking, email=email, lookup_token=lookup_token
    ):
        raise NotFoundError("Booking was not found.")

    now = datetime.now(UTC)
    reserved_until = _as_utc(booking.reserved_until)
    if (
        booking.status in {BookingStatus.RESERVED.value, BookingStatus.PAYMENT_PENDING.value}
        and reserved_until is not None
        and reserved_until <= now
    ):
        await release_expired_reservations(db, now=now, batch_id=booking.batch_id)
        raise ConflictError("Seat reservation has expired. Please reserve seats again.")

    if booking.status not in {
        BookingStatus.RESERVED.value,
        BookingStatus.PAYMENT_PENDING.value,
        BookingStatus.PAYMENT_FAILED.value,
    }:
        raise ConflictError(f"Cannot initiate payment for booking in status {booking.status}.")

    if any(
        p.purpose == PaymentPurpose.BOOKING.value and p.status == "AUTHORIZED"
        for p in booking.payments
    ):
        raise ConflictError(_AUTHORIZED_CONFLICT_MSG)

    if booking.status == BookingStatus.PAYMENT_FAILED.value:
        batch_res = await db.execute(
            select(Batch).where(Batch.id == booking.batch_id).with_for_update()
        )
        batch = batch_res.scalar_one_or_none()
        if batch is None:
            raise NotFoundError("Associated batch not found.")
        if batch.start_date < today_ist():
            raise ConflictError("This departure batch has already departed.")
        if is_batch_booking_closed(batch, now=now):
            raise ConflictError(BOOKING_CLOSED_MESSAGE)
        if batch.status not in {"OPEN", "FULL"}:
            raise ConflictError(f"Batch is currently {batch.status} and not accepting bookings.")
        await release_expired_reservations(db, now=now, batch_id=batch.id, auto_commit=False)
        upd = await db.execute(
            update(Batch)
            .where(
                Batch.id == batch.id,
                Batch.booked_seats + Batch.reserved_seats + Batch.blocked_seats + booking.seat_count
                <= Batch.total_seats,
            )
            .values(
                reserved_seats=Batch.reserved_seats + booking.seat_count,
                status=case(
                    (
                        Batch.booked_seats
                        + Batch.reserved_seats
                        + Batch.blocked_seats
                        + booking.seat_count
                        >= Batch.total_seats,
                        "FULL",
                    ),
                    else_=Batch.status,
                ),
            )
            .returning(Batch.reserved_seats)
        )
        if upd.first() is None:
            await db.refresh(batch)
            raise ConflictError(
                f"Only {batch.seats_left} seat(s) remaining for {batch.batch_code}."
            )
        booking.reserved_until = now + timedelta(minutes=settings.reservation_hold_minutes)

    # Only the upfront part is charged online; an advance booking's balance is collected later.
    amount_paise = booking.upfront_amount_inr * 100
    existing_order = next(
        (
            p
            for p in booking.payments
            if p.status == "CREATED"
            and p.amount_paise == amount_paise
            and p.purpose == PaymentPurpose.BOOKING.value
        ),
        None,
    )
    if existing_order is not None:
        if booking.status == BookingStatus.PAYMENT_FAILED.value:
            # Keep the seats held again above; returning without a commit would drop them.
            transition_booking_status(
                booking,
                BookingStatus.PAYMENT_PENDING,
                reason=f"Reopened payment order {existing_order.provider_order_id}.",
                actor_type="customer",
            )
            await db.commit()
            await db.refresh(existing_order)
        return PaymentOrderResponse(
            payment_id=str(existing_order.id),
            booking_reference=booking.public_reference,
            provider=existing_order.provider,
            order_id=existing_order.provider_order_id,
            amount_paise=existing_order.amount_paise,
            currency=existing_order.currency,
            key_id=checkout_key_id(),
        )

    try:
        order = await gateway.create_order(
            amount_paise=amount_paise,
            currency=booking.currency,
            receipt=booking.public_reference,
            notes={
                "booking_reference": booking.public_reference,
                "batch_id": str(booking.batch_id),
            },
        )
    except Exception:
        await db.rollback()
        raise
    order_id = str(order["id"])

    payment = Payment(
        booking_id=booking.id,
        provider="razorpay",
        provider_order_id=order_id,
        amount_paise=amount_paise,
        currency=booking.currency,
        status="CREATED",
    )
    booking.payments.append(payment)

    if booking.status != BookingStatus.PAYMENT_PENDING.value:
        transition_booking_status(
            booking,
            BookingStatus.PAYMENT_PENDING,
            reason=f"Created payment order {order_id}.",
            actor_type="customer",
        )

    await db.commit()
    await db.refresh(payment)

    return PaymentOrderResponse(
        payment_id=str(payment.id),
        booking_reference=booking.public_reference,
        provider=payment.provider,
        order_id=payment.provider_order_id,
        amount_paise=payment.amount_paise,
        currency=payment.currency,
        key_id=checkout_key_id(),
    )


async def verify_payment_callback(
    db: AsyncSession,
    *,
    payload: PaymentVerifyRequest,
    gateway: RazorpayGateway,
    email: str | None = None,
    lookup_token: str | None = None,
) -> PaymentVerifyResponse:
    """
    Verify Razorpay checkout signature and confirm only if server-side gateway lookup
    reports the payment as captured for the exact order and amount.
    """
    settings = get_settings()
    booking_res = await db.execute(
        select(Booking)
        .options(selectinload(Booking.payments), selectinload(Booking.status_history))
        .where(Booking.public_reference == payload.booking_reference.strip().upper())
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    booking = booking_res.scalar_one_or_none()
    if booking is None or not _is_authorized_for_booking(
        booking, email=email, lookup_token=lookup_token
    ):
        raise NotFoundError("Booking was not found.")

    # Gear orders are verified by the add-on endpoint, which adds the gear to the booking.
    payment = next(
        (
            p
            for p in booking.payments
            if p.provider_order_id == payload.razorpay_order_id
            and p.purpose == PaymentPurpose.BOOKING.value
        ),
        None,
    )
    if payment is None:
        raise NotFoundError("Matching payment order was not found for this booking.")

    if not verify_razorpay_payment_signature(
        order_id=payload.razorpay_order_id,
        payment_id=payload.razorpay_payment_id,
        signature=payload.razorpay_signature,
        key_secret=settings.razorpay_key_secret,
    ):
        raise UnauthorizedError("Invalid payment signature.")

    payment.signature_verified = True
    payment.provider_payment_id = payload.razorpay_payment_id

    gateway_payment = await gateway.fetch_payment(payload.razorpay_payment_id)
    gw_status = str(gateway_payment.get("status", "")).lower()
    gw_order_id = gateway_payment.get("order_id")
    gw_amount = gateway_payment.get("amount")

    if (
        gw_status == "captured"
        and gw_order_id == payment.provider_order_id
        and gw_amount == payment.amount_paise
    ):
        await _confirm_captured_payment(
            db,
            payment=payment,
            booking=booking,
            provider_payment_id=payload.razorpay_payment_id,
            fee_paise=int(gateway_payment.get("fee") or 0),
            tax_paise=int(gateway_payment.get("tax") or 0),
            actor_type="customer",
            reason=f"Verified signature and server-side capture for {payload.razorpay_payment_id}.",
        )
    elif gw_status == "authorized" and payment.status == "CREATED":
        payment.status = "AUTHORIZED"

    await db.commit()
    return PaymentVerifyResponse(
        booking_reference=booking.public_reference,
        booking_status=booking.status,
        payment_status=payment.status,
        signature_verified=payment.signature_verified,
    )


async def process_razorpay_webhook(
    db: AsyncSession,
    *,
    raw_body: bytes,
    signature: str | None,
    event_id_header: str | None = None,
) -> WebhookProcessResponse:
    """Verify raw-body webhook signature and process Razorpay events idempotently."""
    settings = get_settings()
    if not verify_razorpay_webhook_signature(
        raw_body=raw_body,
        signature=signature,
        webhook_secret=settings.razorpay_webhook_secret,
    ):
        raise UnauthorizedError("Invalid Razorpay webhook signature.")

    payload_hash = hashlib.sha256(raw_body).hexdigest()
    event_id = (event_id_header or "").strip() or payload_hash

    existing_event = await db.scalar(
        select(WebhookEvent).where(
            WebhookEvent.provider == "razorpay",
            WebhookEvent.event_id == event_id,
        )
    )
    if existing_event is not None:
        return WebhookProcessResponse(
            status="duplicate_ignored",
            event_id=event_id,
            event_type=existing_event.event_type,
        )

    try:
        body: dict[str, Any] = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise AppError("Malformed webhook JSON body.", status_code=400, code="bad_webhook") from exc

    event_type = str(body.get("event", "unknown"))
    webhook_status = "PROCESSED"

    if event_type == "payment.captured":
        webhook_status = await _handle_payment_captured(db, body)
    elif event_type == "payment.failed":
        webhook_status = await _handle_payment_failed(db, body)
    elif event_type in {"refund.processed", "refund.failed"}:
        webhook_status = await _handle_refund_event(db, body, event_type)
    else:
        webhook_status = "IGNORED"

    db.add(
        WebhookEvent(
            provider="razorpay",
            event_id=event_id,
            event_type=event_type,
            payload_sha256=payload_hash,
            status=webhook_status,
        )
    )
    await db.commit()

    return WebhookProcessResponse(
        status=webhook_status.lower(),
        event_id=event_id,
        event_type=event_type,
    )


async def _handle_payment_captured(db: AsyncSession, body: dict[str, Any]) -> str:
    entity = body.get("payload", {}).get("payment", {}).get("entity", {})
    order_id = entity.get("order_id")
    payment_id = entity.get("id")
    amount = entity.get("amount")
    currency = entity.get("currency", "INR")
    if not order_id:
        return "IGNORED"

    purpose = await db.scalar(select(Payment.purpose).where(Payment.provider_order_id == order_id))
    if purpose == PaymentPurpose.ADDONS.value:
        # Gear added after booking: never touches seats or the booking status.
        return await handle_addon_webhook_capture(db, order_id=order_id, entity=entity)

    locked = await _lock_booking_then_payment(db, order_id)
    if locked is None:
        return "IGNORED"
    booking, payment = locked

    if amount != payment.amount_paise or currency != payment.currency:
        return "IGNORED"

    if payment.purpose == PaymentPurpose.BALANCE.value:
        if payment.share_id is not None:
            await apply_captured_share_payment(
                db,
                payment=payment,
                booking=booking,
                provider_payment_id=payment_id,
                fee_paise=int(entity.get("fee") or 0),
                tax_paise=int(entity.get("tax") or 0),
            )
            return "PROCESSED"
        due_before = booking.balance_due_inr
        apply_captured_balance(
            payment=payment,
            booking=booking,
            provider_payment_id=payment_id,
            fee_paise=int(entity.get("fee") or 0),
            tax_paise=int(entity.get("tax") or 0),
        )
        await absorb_balance_drop(db, booking, payment, due_before - booking.balance_due_inr)
        return "PROCESSED"

    await _confirm_captured_payment(
        db,
        payment=payment,
        booking=booking,
        provider_payment_id=payment_id,
        fee_paise=int(entity.get("fee") or 0),
        tax_paise=int(entity.get("tax") or 0),
        actor_type="webhook",
        reason=f"Confirmed via Razorpay payment.captured ({payment_id or order_id}).",
    )
    return "PROCESSED"


async def _lock_booking_then_payment(
    db: AsyncSession, order_id: str
) -> tuple[Booking, Payment] | None:
    """Lock a webhook's booking, then its payment row.

    Every path that changes a booking and its payments (verify, add-ons, refunds, webhooks)
    takes the booking lock first; locking the payment first here could deadlock against a
    concurrent verify call for the same order.
    """
    booking_id = await db.scalar(
        select(Payment.booking_id).where(Payment.provider_order_id == order_id)
    )
    if booking_id is None:
        return None
    booking = (
        await db.execute(
            select(Booking)
            .options(selectinload(Booking.status_history))
            .where(Booking.id == booking_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    payment = (
        await db.execute(
            select(Payment)
            .where(Payment.provider_order_id == order_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    return booking, payment


async def _handle_payment_failed(db: AsyncSession, body: dict[str, Any]) -> str:
    entity = body.get("payload", {}).get("payment", {}).get("entity", {})
    order_id = entity.get("order_id")
    if not order_id:
        return "IGNORED"

    locked = await _lock_booking_then_payment(db, order_id)
    if locked is None:
        return "IGNORED"
    booking, payment = locked
    if payment.purpose == PaymentPurpose.ADDONS.value:
        return handle_addon_webhook_failure(payment, entity)
    if payment.purpose == PaymentPurpose.BALANCE.value:
        # A failed balance or traveller-share payment never changes the booking, but the row must
        # leave CREATED/AUTHORIZED, or that traveller could never start a new payment.
        if payment.status == "CAPTURED":
            return "IGNORED"
        payment.status = "FAILED"
        payment.provider_payment_id = entity.get("id") or payment.provider_payment_id
        payment.failure_reason = entity.get("error_description") or entity.get("error_reason")
        return "PROCESSED"

    # Guard against out-of-order failure arriving after a successful capture.
    if payment.status == "CAPTURED" or booking.status == BookingStatus.CONFIRMED.value:
        return "IGNORED"

    payment.status = "FAILED"
    payment.provider_payment_id = entity.get("id") or payment.provider_payment_id
    payment.failure_reason = entity.get("error_description") or entity.get("error_reason")

    if booking.status in {BookingStatus.RESERVED.value, BookingStatus.PAYMENT_PENDING.value}:
        await _release_batch_reserved_seats(
            db,
            batch_id=booking.batch_id,
            seat_count=booking.seat_count,
        )
        transition_booking_status(
            booking,
            BookingStatus.PAYMENT_FAILED,
            reason=payment.failure_reason or "Payment failed at gateway.",
            actor_type="webhook",
        )
    return "PROCESSED"


def _refund_id_from_notes(notes: object) -> uuid.UUID | None:
    """Our refund id, sent in the request notes; Razorpay sends `[]` when there are none."""
    if not isinstance(notes, dict):
        return None
    try:
        return uuid.UUID(str(notes.get("refund_id")))
    except ValueError:
        return None


async def _handle_refund_event(
    db: AsyncSession, body: dict[str, Any], event_type: str
) -> str:
    entity = body.get("payload", {}).get("refund", {}).get("entity", {})
    provider_refund_id = entity.get("id")
    provider_payment_id = entity.get("payment_id")
    if not provider_refund_id:
        return "IGNORED"

    # Find booking_id first so every path locks Booking -> Refund (prevents deadlocks).
    booking_id = await db.scalar(
        select(Refund.booking_id).where(Refund.provider_refund_id == provider_refund_id)
    )
    if booking_id is None and provider_payment_id:
        booking_id = await db.scalar(
            select(Payment.booking_id).where(Payment.provider_payment_id == provider_payment_id)
        )
    if booking_id is None:
        return "IGNORED"
    our_refund_id = _refund_id_from_notes(entity.get("notes"))

    booking_res = await db.execute(
        select(Booking)
        .options(
            selectinload(Booking.status_history),
            selectinload(Booking.payments),
            selectinload(Booking.refunds),
        )
        .where(Booking.id == booking_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    booking = booking_res.scalar_one()

    refund_res = await db.execute(
        select(Refund)
        .where(Refund.provider_refund_id == provider_refund_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    refund = refund_res.scalar_one_or_none()
    if refund is None and our_refund_id is not None:
        # Our own request whose reply was lost, or has not been saved yet.
        refund = next(
            (
                r
                for r in booking.refunds
                if r.id == our_refund_id and r.provider_refund_id is None
            ),
            None,
        )
        if refund is not None:
            refund.provider_refund_id = provider_refund_id
    if refund is None and provider_payment_id:
        payment = next(
            (p for p in booking.payments if p.provider_payment_id == provider_payment_id),
            None,
        )
        if payment is None:
            return "IGNORED"
        refund = Refund(
            booking_id=payment.booking_id,
            payment_id=payment.id,
            provider_refund_id=provider_refund_id,
            amount_paise=int(entity.get("amount") or payment.amount_paise),
            status="PENDING",
            reason="Recorded from provider refund webhook.",
        )
        db.add(refund)
        await db.flush()

    if refund is None:
        return "IGNORED"

    payment = next((p for p in booking.payments if p.id == refund.payment_id), None)
    if payment is None:
        payment = await db.get(Payment, refund.payment_id)
    assert payment is not None

    if event_type == "refund.failed":
        if refund.status == "PROCESSED":
            return "IGNORED"
        refund.status = "FAILED"
        if payment.purpose == PaymentPurpose.ADDONS.value:
            return "PROCESSED"
        restore_after_failed_refund(booking, refund, actor_type="webhook")
        return "PROCESSED"

    if refund.status == "PROCESSED":
        return "IGNORED"

    refund.status = "PROCESSED"
    refund.processed_at = datetime.now(UTC)
    if payment.purpose == PaymentPurpose.ADDONS.value:
        # A gear refund is money back for extras; the booking and its seats are unchanged.
        return "PROCESSED"

    await settle_processed_refund(
        db,
        booking,
        keep_seats=refund.keep_seats,
        reason=f"Refund {provider_refund_id} processed.",
        actor_type="webhook",
    )
    return "PROCESSED"


def _refund_response(refund: Refund) -> RefundResponse:
    return RefundResponse(
        id=str(refund.id),
        booking_id=refund.booking_id,
        payment_id=refund.payment_id,
        provider_refund_id=refund.provider_refund_id,
        amount_paise=refund.amount_paise,
        status=refund.status,
        reason=refund.reason,
        processed_at=_as_utc(refund.processed_at),
    )


async def create_balance_order(
    db: AsyncSession,
    *,
    booking_reference: str,
    gateway: RazorpayGateway,
    email: str | None = None,
    lookup_token: str | None = None,
) -> PaymentOrderResponse:
    """Create (or reuse) a Razorpay order for the remaining balance on a confirmed booking."""
    await ensure_online_payments_open(db)
    booking = await _load_booking_with_relations(
        db, public_reference=booking_reference.strip().upper(), for_update=True
    )
    if booking is None or not _is_authorized_for_booking(
        booking, email=email, lookup_token=lookup_token
    ):
        raise NotFoundError("Booking was not found.")
    if await has_active_split(db, booking.id):
        raise split_active_error()
    if booking.status not in TRAVELLING_STATUSES:
        raise ConflictError("Balance can only be paid on a confirmed booking.")
    if booking.balance_due_inr <= 0:
        raise ConflictError("No remaining balance is due on this booking.")

    amount_paise = booking.balance_due_inr * 100
    payments_res = await db.execute(
        select(Payment).where(Payment.booking_id == booking.id, Payment.share_id.is_(None))
    )
    existing_payments = list(payments_res.scalars().all())
    if any(
        p.purpose == PaymentPurpose.BALANCE.value and p.status == "AUTHORIZED"
        for p in existing_payments
    ):
        raise ConflictError(_AUTHORIZED_CONFLICT_MSG)
    for existing in existing_payments:
        if (
            existing.purpose == PaymentPurpose.BALANCE.value
            and existing.status == "CREATED"
            and existing.amount_paise == amount_paise
        ):
            return PaymentOrderResponse(
                payment_id=str(existing.id),
                booking_reference=booking.public_reference,
                provider=existing.provider,
                order_id=existing.provider_order_id,
                amount_paise=existing.amount_paise,
                currency=existing.currency,
                key_id=checkout_key_id(),
            )

    order = await gateway.create_order(
        amount_paise=amount_paise,
        currency=booking.currency,
        receipt=f"{booking.public_reference}-BAL",
        notes={"booking_reference": booking.public_reference, "purpose": "balance_due"},
    )
    payment = Payment(
        booking_id=booking.id,
        provider="razorpay",
        provider_order_id=str(order["id"]),
        amount_paise=amount_paise,
        currency=booking.currency,
        status="CREATED",
        purpose=PaymentPurpose.BALANCE.value,
    )
    db.add(payment)
    await db.commit()
    await db.refresh(payment)
    return PaymentOrderResponse(
        payment_id=str(payment.id),
        booking_reference=booking.public_reference,
        provider=payment.provider,
        order_id=payment.provider_order_id,
        amount_paise=payment.amount_paise,
        currency=payment.currency,
        key_id=checkout_key_id(),
    )


async def verify_balance_payment(
    db: AsyncSession,
    *,
    booking_reference: str,
    payload: BalanceVerifyRequest,
    gateway: RazorpayGateway,
    email: str | None = None,
    lookup_token: str | None = None,
) -> BookingReservationResponse:
    """Verify Razorpay signature and capture status, then clear remaining balance_due_inr."""
    settings = get_settings()
    booking = await _load_booking_with_relations(
        db, public_reference=booking_reference.strip().upper(), for_update=True
    )
    if booking is None or not _is_authorized_for_booking(
        booking, email=email, lookup_token=lookup_token
    ):
        raise NotFoundError("Booking was not found.")

    payment_res = await db.execute(
        select(Payment).where(
            Payment.booking_id == booking.id,
            Payment.purpose == PaymentPurpose.BALANCE.value,
            Payment.provider_order_id == payload.razorpay_order_id,
            # A traveller's share order settles through its own link, never here.
            Payment.share_id.is_(None),
        )
    )
    payment = payment_res.scalar_one_or_none()
    if payment is None:
        raise NotFoundError("Matching balance payment order was not found for this booking.")

    if not verify_razorpay_payment_signature(
        order_id=payload.razorpay_order_id,
        payment_id=payload.razorpay_payment_id,
        signature=payload.razorpay_signature,
        key_secret=settings.razorpay_key_secret,
    ):
        raise UnauthorizedError("Invalid payment signature.")
    payment.signature_verified = True

    if payment.status != "CAPTURED":
        gateway_payment = await gateway.fetch_payment(payload.razorpay_payment_id)
        gw_status = str(gateway_payment.get("status", "")).lower()
        if (
            gw_status == "captured"
            and gateway_payment.get("order_id") == payment.provider_order_id
            and gateway_payment.get("amount") == payment.amount_paise
        ):
            due_before = booking.balance_due_inr
            apply_captured_balance(
                payment=payment,
                booking=booking,
                provider_payment_id=payload.razorpay_payment_id,
                fee_paise=int(gateway_payment.get("fee") or 0),
                tax_paise=int(gateway_payment.get("tax") or 0),
            )
            await absorb_balance_drop(db, booking, payment, due_before - booking.balance_due_inr)
        elif gw_status == "authorized" and payment.status == "CREATED":
            payment.status = "AUTHORIZED"
            payment.provider_payment_id = payload.razorpay_payment_id
        else:
            raise ConflictError("Balance payment is not captured yet by Razorpay.")

    await db.commit()
    refreshed = await _load_booking_with_relations(db, booking_id=booking.id)
    assert refreshed is not None
    return _map_booking_response(refreshed, include_lookup_token=False)


_ONLINE_REFUND_STATUSES: frozenset[str] = frozenset(
    {
        BookingStatus.CONFIRMED.value,
        BookingStatus.PARTIALLY_REFUNDED.value,
        BookingStatus.REFUND_PENDING.value,
        # Cancelled first, refunded later: the money can still go back.
        BookingStatus.CANCELLED.value,
    }
)


async def _lock_booking_for_refund(db: AsyncSession, booking_id: uuid.UUID) -> Booking:
    booking = (
        await db.execute(
            select(Booking)
            .options(
                selectinload(Booking.payments),
                selectinload(Booking.refunds),
                selectinload(Booking.status_history),
            )
            .where(Booking.id == booking_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if booking is None:
        raise NotFoundError("Booking was not found.")
    return booking


def _online_payment_to_refund(booking: Booking, payment_id: uuid.UUID | None) -> Payment:
    """The captured Razorpay payment a refund goes back to."""
    if payment_id is not None:
        payment = next((p for p in booking.payments if p.id == payment_id), None)
        if payment is None:
            raise NotFoundError("Payment was not found on this booking.")
        if payment.purpose == PaymentPurpose.BOOKING.value:
            raise ConflictError("Use the booking refund (no paymentId) for the booking payment.")
        if payment.purpose == PaymentPurpose.ADDONS.value:
            # Gear money goes back whatever the booking status, even after a cancellation.
            if payment.status != "CAPTURED" or not payment.provider_payment_id:
                raise ConflictError("Only a captured gear payment can be refunded.")
            return payment
    if booking.status not in _ONLINE_REFUND_STATUSES:
        raise ConflictError(f"Booking in status {booking.status} is not eligible for refund.")
    found = next(
        (
            p
            for p in booking.payments
            if p.status == "CAPTURED"
            and p.provider_payment_id
            and (
                p.id == payment_id
                if payment_id is not None
                else p.purpose == PaymentPurpose.BOOKING.value
            )
        ),
        None,
    )
    if found is None:
        raise ConflictError("No captured payment record found for this booking.")
    return found


async def initiate_admin_refund(
    db: AsyncSession,
    *,
    booking_id: uuid.UUID,
    payload: RefundCreateRequest,
    admin: AdminUser,
    gateway: RazorpayGateway,
    idempotency_key: str,
) -> RefundResponse:
    """Save a refund request, then ask Razorpay for it; its webhook confirms completion.

    The row is committed first, so a crash or a lost reply can never hide a refund. Repeating
    the same `idempotency_key` returns the same refund.
    """
    admin_id = admin.id
    booking = await _lock_booking_for_refund(db, booking_id)

    earlier = next((r for r in booking.refunds if r.idempotency_key == idempotency_key), None)
    if earlier is not None:
        if payload.amount_paise not in (None, earlier.amount_paise) or (
            payload.payment_id not in (None, earlier.payment_id)
        ):
            raise ConflictError("This request was already used for a different refund.")
        if earlier.status == "FAILED":
            raise ConflictError("That refund failed. Start a new refund to try again.")
        if earlier.provider_refund_id is None:
            return await _send_refund(db, booking, earlier, gateway=gateway, admin_id=admin_id)
        return _refund_response(earlier)

    payment = _online_payment_to_refund(booking, payload.payment_id)
    is_gear = payment.purpose == PaymentPurpose.ADDONS.value
    remaining_paise = min(
        payment.amount_paise - allocated_refund_paise(booking, payment), cash_left_paise(booking)
    )
    if remaining_paise > 0 and payload.cancellation_id is not None:
        owed_paise = await refundable_for_cancellation(db, booking, payload.cancellation_id)
        remaining_paise = min(remaining_paise, owed_paise)
    if remaining_paise <= 0:
        raise ConflictError(
            "This gear payment has already been fully refunded or is pending."
            if is_gear
            else "Payment has already been fully refunded or has a pending refund."
        )
    refund_amount = payload.amount_paise if payload.amount_paise is not None else remaining_paise
    if refund_amount > remaining_paise:
        raise ConflictError(
            f"Requested refund exceeds remaining refundable amount ({remaining_paise} paise)."
        )

    refund = Refund(
        id=uuid.uuid4(),
        booking_id=booking.id,
        payment_id=payment.id,
        amount_paise=refund_amount,
        status="PENDING",
        reason=payload.reason,
        requested_by_admin_id=admin_id,
        idempotency_key=idempotency_key,
        keep_seats=payload.keep_seats or payload.cancellation_id is not None,
        cancellation_id=payload.cancellation_id,
    )
    booking.refunds.append(refund)

    if not is_gear:
        _mark_refund_requested(booking, refund, admin_id=admin_id)
    details: dict[str, Any] = {
        "refund_id": str(refund.id),
        "refund_amount_paise": refund_amount,
        "reason": payload.reason,
        "payment_id": str(payment.id),
        "purpose": payment.purpose,
        "keep_seats": payload.keep_seats,
    }
    db.add(
        AuditLog(
            actor_admin_id=admin_id,
            action="refund.requested",
            resource_type="booking",
            resource_id=str(booking.id),
            details=details,
        )
    )
    await db.commit()
    return await _send_refund(db, booking, refund, gateway=gateway, admin_id=admin_id)


def _mark_refund_requested(booking: Booking, refund: Refund, *, admin_id: uuid.UUID) -> None:
    """Show the booking as awaiting a refund only when that refund will end it.

    A part refund (or one that keeps the seats) leaves the group on the roster, able to pay
    its balance or change dates, while the refund itself stays visible as pending.
    """
    note = f"Refund of ₹{refund.amount_paise / 100:,.2f} requested by admin."
    ends_booking = refunds_everything(booking) and not refund.keep_seats
    if ends_booking and booking.status in TRAVELLING_STATUSES:
        transition_booking_status(
            booking,
            BookingStatus.REFUND_PENDING,
            reason=note,
            actor_type="admin",
            actor_id=str(admin_id),
        )
        return
    booking.status_history.append(
        BookingStatusHistory(
            from_status=booking.status,
            to_status=booking.status,
            reason=note,
            actor_type="admin",
            actor_id=str(admin_id),
        )
    )


async def retry_unconfirmed_refund(
    db: AsyncSession,
    *,
    booking_id: uuid.UUID,
    refund_id: uuid.UUID,
    admin: AdminUser,
    gateway: RazorpayGateway,
) -> RefundResponse:
    """Ask Razorpay again for a saved refund it never confirmed, without risking a second one."""
    admin_id = admin.id
    booking = await _lock_booking_for_refund(db, booking_id)
    refund = next((r for r in booking.refunds if r.id == refund_id), None)
    if refund is None:
        raise NotFoundError("Refund was not found on this booking.")
    if refund.provider_refund_id is not None:
        return _refund_response(refund)
    if refund.status != "PENDING":
        raise ConflictError("That refund failed. Start a new refund to try again.")
    return await _send_refund(db, booking, refund, gateway=gateway, admin_id=admin_id)


async def _send_refund(
    db: AsyncSession,
    booking: Booking,
    refund: Refund,
    *,
    gateway: RazorpayGateway,
    admin_id: uuid.UUID,
) -> RefundResponse:
    payment = next(p for p in booking.payments if p.id == refund.payment_id)
    assert payment.provider_payment_id is not None
    booking_id, refund_id = booking.id, refund.id
    request = {
        "payment_id": payment.provider_payment_id,
        "amount_paise": refund.amount_paise,
        "notes": {
            "refund_id": str(refund_id),
            "booking_reference": booking.public_reference,
            "reason": refund.reason or "",
            "purpose": payment.purpose,
        },
        "idempotency_key": str(refund_id),
        "receipt": str(refund_id),
    }
    # Never hold the booking lock while waiting for Razorpay.
    await db.commit()
    try:
        gw_refund = await gateway.create_refund(**request)
    except AppError as exc:
        if isinstance(exc, RefundRejectedError) or exc.code == "payment_gateway_unconfigured":
            booking = await _lock_booking_for_refund(db, booking_id)
            refund = next(r for r in booking.refunds if r.id == refund_id)
            if refund.status == "PENDING" and refund.provider_refund_id is None:
                refund.status = "FAILED"
                restore_after_failed_refund(
                    booking, refund, actor_type="admin", actor_id=str(admin_id)
                )
            await db.commit()
        raise

    booking = await _lock_booking_for_refund(db, booking_id)
    refund = next(r for r in booking.refunds if r.id == refund_id)
    if refund.provider_refund_id is None:
        refund.provider_refund_id = str(gw_refund["id"])
    await db.commit()
    await db.refresh(refund)
    return _refund_response(refund)
