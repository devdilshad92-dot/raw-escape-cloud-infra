import hashlib
import json
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import case, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import get_settings
from app.core.exceptions import AppError, ConflictError, NotFoundError, UnauthorizedError
from app.integrations.razorpay.client import (
    RazorpayGateway,
    verify_razorpay_payment_signature,
    verify_razorpay_webhook_signature,
)
from app.models import (
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    BookingStatus,
    Payment,
    PaymentPurpose,
    Refund,
    WebhookEvent,
)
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
    if payment.status == "CAPTURED" and booking.status == BookingStatus.CONFIRMED.value:
        return

    now = datetime.now(UTC)
    payment.status = "CAPTURED"
    if provider_payment_id:
        payment.provider_payment_id = provider_payment_id
    payment.fee_paise = max(0, fee_paise)
    payment.tax_paise = max(0, tax_paise)
    payment.captured_at = payment.captured_at or now

    if booking.status == BookingStatus.CONFIRMED.value:
        return

    batch_res = await db.execute(
        select(Batch).where(Batch.id == booking.batch_id).with_for_update()
    )
    batch = batch_res.scalar_one_or_none()
    if batch is None:
        raise NotFoundError("Associated batch not found.")

    if booking.status in {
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
                        Batch.booked_seats + booking.seat_count + decremented >= Batch.total_seats,
                        "FULL",
                    ),
                    else_=Batch.status,
                ),
            )
        )
    elif booking.status in {
        BookingStatus.EXPIRED.value,
        BookingStatus.PAYMENT_FAILED.value,
        BookingStatus.PENDING.value,
    }:
        # Delayed capture recovery: only allocate if capacity remains; otherwise flag refund.
        upd = await db.execute(
            update(Batch)
            .where(
                Batch.id == batch.id,
                Batch.booked_seats + Batch.reserved_seats + booking.seat_count <= Batch.total_seats,
            )
            .values(
                booked_seats=Batch.booked_seats + booking.seat_count,
                status=case(
                    (
                        Batch.booked_seats + Batch.reserved_seats + booking.seat_count
                        >= Batch.total_seats,
                        "FULL",
                    ),
                    else_=Batch.status,
                ),
            )
            .returning(Batch.id)
        )
        if upd.first() is None:
            booking.status = BookingStatus.REFUND_PENDING.value
            booking.notes = (
                "Payment captured after reservation expiry and batch sold out; refund required."
            )
            return

    booking.confirmed_at = now
    from app.services.booking import ensure_squad_referral_code

    await ensure_squad_referral_code(db, booking)
    if booking.status == BookingStatus.EXPIRED.value:
        # Transition cleanly without violating state machine when delayed capture recovers seats.
        booking.status = BookingStatus.CONFIRMED.value
        from app.models import BookingStatusHistory

        booking.status_history.append(
            BookingStatusHistory(
                from_status=BookingStatus.EXPIRED.value,
                to_status=BookingStatus.CONFIRMED.value,
                reason=f"{reason} (recovered expired reservation with available capacity)",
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
        return PaymentOrderResponse(
            payment_id=str(existing_order.id),
            booking_reference=booking.public_reference,
            provider=existing_order.provider,
            order_id=existing_order.provider_order_id,
            amount_paise=existing_order.amount_paise,
            currency=existing_order.currency,
            key_id=settings.razorpay_key_id,
        )

    order = await gateway.create_order(
        amount_paise=amount_paise,
        currency=booking.currency,
        receipt=booking.public_reference,
        notes={
            "booking_reference": booking.public_reference,
            "batch_id": str(booking.batch_id),
        },
    )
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
        key_id=settings.razorpay_key_id,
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


async def _handle_refund_event(
    db: AsyncSession, body: dict[str, Any], event_type: str
) -> str:
    entity = body.get("payload", {}).get("refund", {}).get("entity", {})
    provider_refund_id = entity.get("id")
    provider_payment_id = entity.get("payment_id")
    if not provider_refund_id:
        return "IGNORED"

    refund_res = await db.execute(
        select(Refund).where(Refund.provider_refund_id == provider_refund_id).with_for_update()
    )
    refund = refund_res.scalar_one_or_none()
    if refund is None and provider_payment_id:
        payment = await db.scalar(
            select(Payment).where(Payment.provider_payment_id == provider_payment_id)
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

    if event_type == "refund.failed":
        refund.status = "FAILED"
        return "PROCESSED"

    refund.status = "PROCESSED"
    refund.processed_at = datetime.now(UTC)

    booking_res = await db.execute(
        select(Booking)
        .options(selectinload(Booking.status_history))
        .where(Booking.id == refund.booking_id)
        .with_for_update()
    )
    booking = booking_res.scalar_one()
    payment = await db.get(Payment, refund.payment_id)
    assert payment is not None
    if payment.purpose == PaymentPurpose.ADDONS.value:
        # A gear refund is money back for extras; the booking and its seats are unchanged.
        return "PROCESSED"

    all_refunds_res = await db.execute(
        select(Refund).where(Refund.payment_id == payment.id, Refund.status == "PROCESSED")
    )
    total_refunded = sum(r.amount_paise for r in all_refunds_res.scalars().all())
    target_status = (
        BookingStatus.REFUNDED
        if total_refunded >= payment.amount_paise
        else BookingStatus.PARTIALLY_REFUNDED
    )

    if booking.status != target_status.value:
        if target_status == BookingStatus.REFUNDED:
            await db.execute(
                update(Batch)
                .where(Batch.id == booking.batch_id)
                .values(
                    booked_seats=case(
                        (
                            Batch.booked_seats >= booking.seat_count,
                            Batch.booked_seats - booking.seat_count,
                        ),
                        else_=0,
                    ),
                    status=case(
                        (Batch.status == "FULL", "OPEN"),
                        else_=Batch.status,
                    ),
                )
            )
        transition_booking_status(
            booking,
            target_status,
            reason=f"Refund {provider_refund_id} processed.",
            actor_type="webhook",
        )
    return "PROCESSED"


def _allocated_refund_paise(booking: Booking, payment: Payment) -> int:
    """Refunds already requested or processed against one payment."""
    return sum(
        r.amount_paise
        for r in booking.refunds
        if r.payment_id == payment.id and r.status in {"PENDING", "PROCESSED"}
    )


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


async def _initiate_gear_refund(
    db: AsyncSession,
    *,
    booking: Booking,
    payload: RefundCreateRequest,
    admin: AdminUser,
    gateway: RazorpayGateway,
) -> RefundResponse:
    """Refund a captured gear (ADDONS) payment on the locked booking.

    Allowed whatever the booking status, since gear paid after a cancellation must go back.
    The booking status and seats are untouched; the Refund row is the financial record.
    """
    payment = next((p for p in booking.payments if p.id == payload.payment_id), None)
    if payment is None:
        raise NotFoundError("Payment was not found on this booking.")
    if payment.purpose != PaymentPurpose.ADDONS.value:
        raise ConflictError("Use the booking refund (no paymentId) for the booking payment.")
    if payment.status != "CAPTURED" or not payment.provider_payment_id:
        raise ConflictError("Only a captured gear payment can be refunded.")

    remaining_paise = payment.amount_paise - _allocated_refund_paise(booking, payment)
    if remaining_paise <= 0:
        raise ConflictError("This gear payment has already been fully refunded or is pending.")
    refund_amount = payload.amount_paise if payload.amount_paise is not None else remaining_paise
    if refund_amount > remaining_paise:
        raise ConflictError(
            f"Requested refund exceeds remaining refundable amount ({remaining_paise} paise)."
        )

    gw_refund = await gateway.create_refund(
        payment_id=payment.provider_payment_id,
        amount_paise=refund_amount,
        notes={
            "booking_reference": booking.public_reference,
            "reason": payload.reason,
            "purpose": PaymentPurpose.ADDONS.value,
        },
    )
    refund = Refund(
        booking_id=booking.id,
        payment_id=payment.id,
        provider_refund_id=str(gw_refund["id"]),
        amount_paise=refund_amount,
        status="PENDING",
        reason=payload.reason,
        requested_by_admin_id=admin.id,
    )
    booking.refunds.append(refund)
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="refund.requested",
            resource_type="booking",
            resource_id=str(booking.id),
            details={
                "refund_amount_paise": refund_amount,
                "reason": payload.reason,
                "payment_id": str(payment.id),
                "purpose": PaymentPurpose.ADDONS.value,
            },
        )
    )
    await db.commit()
    await db.refresh(refund)
    return _refund_response(refund)


async def create_balance_order(
    db: AsyncSession,
    *,
    booking_reference: str,
    gateway: RazorpayGateway,
    email: str | None = None,
    lookup_token: str | None = None,
) -> PaymentOrderResponse:
    """Create (or reuse) a Razorpay order for the remaining balance on a confirmed booking."""
    settings = get_settings()
    booking = await _load_booking_with_relations(
        db, public_reference=booking_reference.strip().upper(), for_update=True
    )
    if booking is None or not _is_authorized_for_booking(
        booking, email=email, lookup_token=lookup_token
    ):
        raise NotFoundError("Booking was not found.")
    if booking.status != BookingStatus.CONFIRMED.value:
        raise ConflictError("Balance can only be paid on a confirmed booking.")
    if booking.balance_due_inr <= 0:
        raise ConflictError("No remaining balance is due on this booking.")

    amount_paise = booking.balance_due_inr * 100
    payments_res = await db.execute(select(Payment).where(Payment.booking_id == booking.id))
    for existing in payments_res.scalars().all():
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
                key_id=settings.razorpay_key_id,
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
        key_id=settings.razorpay_key_id,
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
            payment.status = "CAPTURED"
            payment.provider_payment_id = payload.razorpay_payment_id
            payment.fee_paise = int(gateway_payment.get("fee") or 0)
            payment.tax_paise = int(gateway_payment.get("tax") or 0)
            payment.captured_at = datetime.now(UTC)
            booking.balance_due_inr = 0
            booking.balance_paid_at = datetime.now(UTC)
        elif gw_status == "authorized" and payment.status == "CREATED":
            payment.status = "AUTHORIZED"
            payment.provider_payment_id = payload.razorpay_payment_id
        else:
            raise ConflictError("Balance payment is not captured yet by Razorpay.")

    await db.commit()
    refreshed = await _load_booking_with_relations(db, booking_id=booking.id)
    assert refreshed is not None
    return _map_booking_response(refreshed, include_lookup_token=False)


async def initiate_admin_refund(
    db: AsyncSession,
    *,
    booking_id: uuid.UUID,
    payload: RefundCreateRequest,
    admin: AdminUser,
    gateway: RazorpayGateway,
) -> RefundResponse:
    """Request a full or partial refund from Razorpay without assuming immediate completion."""
    booking_res = await db.execute(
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
    booking = booking_res.scalar_one_or_none()
    if booking is None:
        raise NotFoundError("Booking was not found.")

    if payload.payment_id is not None:
        return await _initiate_gear_refund(
            db, booking=booking, payload=payload, admin=admin, gateway=gateway
        )

    if booking.status not in {
        BookingStatus.CONFIRMED.value,
        BookingStatus.PARTIALLY_REFUNDED.value,
    }:
        raise ConflictError(f"Booking in status {booking.status} is not eligible for refund.")

    # The booking's own payment; gear paid for after booking is a separate ADDONS payment.
    captured_payment = next(
        (
            p
            for p in booking.payments
            if p.status == "CAPTURED"
            and p.provider_payment_id
            and p.purpose == PaymentPurpose.BOOKING.value
        ),
        None,
    )
    if captured_payment is None or captured_payment.provider_payment_id is None:
        raise ConflictError("No captured payment record found for this booking.")

    allocated_refunds = _allocated_refund_paise(booking, captured_payment)
    remaining_paise = captured_payment.amount_paise - allocated_refunds
    if remaining_paise <= 0:
        raise ConflictError("Payment has already been fully refunded or has a pending refund.")

    refund_amount = payload.amount_paise if payload.amount_paise is not None else remaining_paise
    if refund_amount > remaining_paise:
        raise ConflictError(
            f"Requested refund exceeds remaining refundable amount ({remaining_paise} paise)."
        )

    gw_refund = await gateway.create_refund(
        payment_id=captured_payment.provider_payment_id,
        amount_paise=refund_amount,
        notes={"booking_reference": booking.public_reference, "reason": payload.reason},
    )

    refund = Refund(
        booking_id=booking.id,
        payment_id=captured_payment.id,
        provider_refund_id=str(gw_refund["id"]),
        amount_paise=refund_amount,
        status="PENDING",
        reason=payload.reason,
        requested_by_admin_id=admin.id,
    )
    booking.refunds.append(refund)

    transition_booking_status(
        booking,
        BookingStatus.REFUND_PENDING,
        reason=f"Refund {refund.provider_refund_id} requested by admin.",
        actor_type="admin",
        actor_id=str(admin.id),
    )
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="refund.requested",
            resource_type="booking",
            resource_id=str(booking.id),
            details={"refund_amount_paise": refund_amount, "reason": payload.reason},
        )
    )
    await db.commit()
    await db.refresh(refund)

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
