"""Gear add-ons paid for after a booking is confirmed.

Flow: the customer picks gear on their booking pass -> `create_addon_order` prices it from the
trip's rate card and opens a separate Razorpay order (an ADDONS payment) -> the gear is added
to the booking only when the capture is verified, by `verify_addon_payment` or the webhook.

Applying a capture is idempotent and runs with the booking row locked, so duplicate or
concurrent verify/webhook deliveries add each order's gear exactly once. The booking's
`gear_addons`, `addons_total_inr`, `total_amount_inr` and `upfront_amount_inr` change together
in one transaction, keeping the database check constraints true.
"""

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import today_ist
from app.core.config import get_settings
from app.core.exceptions import ConflictError, NotFoundError, UnauthorizedError
from app.integrations.razorpay.client import (
    RazorpayGateway,
    verify_razorpay_payment_signature,
)
from app.models import (
    Batch,
    Booking,
    BookingStatus,
    Payment,
    PaymentPurpose,
    SiteSettings,
)
from app.schemas.payment import (
    AddonOrderRequest,
    AddonOrderResponse,
    AddonVerifyRequest,
    AddonVerifyResponse,
)
from app.schemas.public import GearAddonSchema, resolve_post_booking_addons
from app.services.booking import _is_authorized_for_booking
from app.services.pauses import ensure_online_payments_open
from app.services.pricing import gear_request_key, price_gear

# Bookings that may still receive gear; anything else (cancelled, refunded...) may not.
_ADDON_ELIGIBLE_STATUSES = {BookingStatus.CONFIRMED.value}
# A capture for a booking in these states still adds the gear (it was paid for).
_ADDON_APPLY_STATUSES = {BookingStatus.CONFIRMED.value, BookingStatus.COMPLETED.value}


async def _addons_enabled(db: AsyncSession) -> bool:
    row = await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    return resolve_post_booking_addons(row.post_booking_addons if row else None).enabled


async def _lock_booking(
    db: AsyncSession,
    *,
    booking_reference: str,
    email: str | None,
    lookup_token: str | None,
) -> Booking:
    """Load and lock the booking, hiding it unless the caller proves ownership."""
    result = await db.execute(
        select(Booking)
        .options(
            selectinload(Booking.payments),
            selectinload(Booking.batch).selectinload(Batch.trip),
        )
        .where(Booking.public_reference == booking_reference.strip().upper())
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    booking = result.scalar_one_or_none()
    if booking is None or not _is_authorized_for_booking(
        booking, email=email, lookup_token=lookup_token
    ):
        raise NotFoundError("Booking was not found.")
    return booking


def _merge_lines(
    current: list[dict[str, Any]], added: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Add lines to the booking's gear, combining same item, mode and unit price."""
    merged = [dict(line) for line in current or []]
    for line in added:
        match = next(
            (
                m
                for m in merged
                if m.get("item_id") == line["item_id"]
                and m.get("mode") == line["mode"]
                and m.get("unit_price_inr") == line["unit_price_inr"]
            ),
            None,
        )
        if match is None:
            merged.append(dict(line))
        else:
            match["quantity"] = int(match["quantity"]) + int(line["quantity"])
            match["line_total_inr"] = int(match["line_total_inr"]) + int(line["line_total_inr"])
    return merged


def apply_captured_addons(
    *,
    payment: Payment,
    booking: Booking,
    provider_payment_id: str | None,
    fee_paise: int = 0,
    tax_paise: int = 0,
) -> bool:
    """Record a verified ADDONS capture and add its gear to the (locked) booking once.

    Returns True when the gear is on the booking, including when an earlier delivery already
    added it. A capture for a booking that is no longer active is recorded but not applied,
    and flagged for a refund.
    """
    if payment.status == "CAPTURED":
        return payment.failure_reason is None

    payment.status = "CAPTURED"
    if provider_payment_id:
        payment.provider_payment_id = provider_payment_id
    payment.fee_paise = max(0, fee_paise)
    payment.tax_paise = max(0, tax_paise)
    payment.captured_at = payment.captured_at or datetime.now(UTC)

    if booking.status not in _ADDON_APPLY_STATUSES:
        payment.failure_reason = (
            f"Gear payment captured while the booking was {booking.status}; refund required."
        )
        return False

    lines = list(payment.addon_lines or [])
    total = sum(int(line["line_total_inr"]) for line in lines)
    # Reassign (not mutate) the JSON list so SQLAlchemy writes it.
    booking.gear_addons = _merge_lines(booking.gear_addons, lines)
    booking.addons_total_inr += total
    booking.total_amount_inr += total
    # The gear was paid online, so it belongs to the upfront (online) part of the total.
    booking.upfront_amount_inr += total
    return True


async def create_addon_order(
    db: AsyncSession,
    *,
    booking_reference: str,
    payload: AddonOrderRequest,
    gateway: RazorpayGateway,
    email: str | None = None,
    lookup_token: str | None = None,
) -> AddonOrderResponse:
    """Price the requested gear and open (or reuse) a Razorpay order for it."""
    await ensure_online_payments_open(db)
    if not await _addons_enabled(db):
        raise ConflictError("Adding gear after booking is not available.")

    booking = await _lock_booking(
        db, booking_reference=booking_reference, email=email, lookup_token=lookup_token
    )
    if booking.status not in _ADDON_ELIGIBLE_STATUSES:
        raise ConflictError("Gear can only be added to a confirmed booking.")
    if booking.batch.start_date <= today_ist():
        raise ConflictError("Gear can no longer be added because the trek has started.")

    if any(
        p.purpose == PaymentPurpose.ADDONS.value and p.status == "AUTHORIZED"
        for p in booking.payments
    ):
        raise ConflictError("Your payment is being processed. Please check again in a few minutes.")

    pricing = price_gear(booking.batch.trip, payload.items)
    amount_paise = pricing.total_inr * 100
    settings = get_settings()

    def response(payment: Payment) -> AddonOrderResponse:
        return AddonOrderResponse(
            payment_id=str(payment.id),
            booking_reference=booking.public_reference,
            provider=payment.provider,
            order_id=payment.provider_order_id,
            amount_paise=payment.amount_paise,
            currency=payment.currency,
            key_id=settings.razorpay_key_id,
            addons=[GearAddonSchema.model_validate(line) for line in payment.addon_lines or []],
            addons_total_inr=payment.amount_paise // 100,
        )

    # A retried request for the same gear reuses its open order instead of creating another.
    wanted = gear_request_key(pricing.lines)
    for existing in booking.payments:
        if (
            existing.purpose == PaymentPurpose.ADDONS.value
            and existing.status == "CREATED"
            and existing.amount_paise == amount_paise
            and gear_request_key(existing.addon_lines or []) == wanted
        ):
            return response(existing)

    order = await gateway.create_order(
        amount_paise=amount_paise,
        currency=booking.currency,
        receipt=f"{booking.public_reference}-GEAR",
        notes={"booking_reference": booking.public_reference, "purpose": "gear_addons"},
    )
    payment = Payment(
        booking_id=booking.id,
        provider="razorpay",
        provider_order_id=str(order["id"]),
        amount_paise=amount_paise,
        currency=booking.currency,
        status="CREATED",
        purpose=PaymentPurpose.ADDONS.value,
        addon_lines=pricing.lines,
    )
    booking.payments.append(payment)
    await db.commit()
    await db.refresh(payment)
    return response(payment)


async def verify_addon_payment(
    db: AsyncSession,
    *,
    booking_reference: str,
    payload: AddonVerifyRequest,
    gateway: RazorpayGateway,
    email: str | None = None,
    lookup_token: str | None = None,
) -> AddonVerifyResponse:
    """Verify the checkout signature, then add the gear only if Razorpay reports the exact
    order and amount as captured. A redirect or callback alone never adds gear."""
    settings = get_settings()
    booking = await _lock_booking(
        db, booking_reference=booking_reference, email=email, lookup_token=lookup_token
    )
    payment = next(
        (
            p
            for p in booking.payments
            if p.purpose == PaymentPurpose.ADDONS.value
            and p.provider_order_id == payload.razorpay_order_id
        ),
        None,
    )
    if payment is None:
        raise NotFoundError("Matching gear payment was not found for this booking.")

    if not verify_razorpay_payment_signature(
        order_id=payload.razorpay_order_id,
        payment_id=payload.razorpay_payment_id,
        signature=payload.razorpay_signature,
        key_secret=settings.razorpay_key_secret,
    ):
        raise UnauthorizedError("Invalid payment signature.")
    payment.signature_verified = True

    applied = payment.status == "CAPTURED" and payment.failure_reason is None
    if payment.status != "CAPTURED":
        gateway_payment = await gateway.fetch_payment(payload.razorpay_payment_id)
        gw_status = str(gateway_payment.get("status", "")).lower()
        if (
            gw_status == "captured"
            and gateway_payment.get("order_id") == payment.provider_order_id
            and gateway_payment.get("amount") == payment.amount_paise
        ):
            applied = apply_captured_addons(
                payment=payment,
                booking=booking,
                provider_payment_id=payload.razorpay_payment_id,
                fee_paise=int(gateway_payment.get("fee") or 0),
                tax_paise=int(gateway_payment.get("tax") or 0),
            )
        elif gw_status == "authorized" and payment.status == "CREATED":
            payment.status = "AUTHORIZED"
            payment.provider_payment_id = payload.razorpay_payment_id

    await db.commit()
    return AddonVerifyResponse(
        booking_reference=booking.public_reference,
        payment_status=payment.status,
        signature_verified=payment.signature_verified,
        addons_applied=applied,
        gear_addons=[GearAddonSchema.model_validate(line) for line in booking.gear_addons or []],
        addons_total_inr=booking.addons_total_inr,
        total_amount_inr=booking.total_amount_inr,
    )


async def handle_addon_webhook_capture(
    db: AsyncSession, *, order_id: str, entity: dict[str, Any]
) -> str:
    """Apply a `payment.captured` webhook for an ADDONS order.

    Locks the booking before the payment, the same order the verify endpoint uses, so the
    two cannot deadlock.
    """
    booking_id = await db.scalar(
        select(Payment.booking_id).where(Payment.provider_order_id == order_id)
    )
    booking = (
        await db.execute(
            select(Booking)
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
    if entity.get("amount") != payment.amount_paise or entity.get(
        "currency", "INR"
    ) != payment.currency:
        return "IGNORED"
    apply_captured_addons(
        payment=payment,
        booking=booking,
        provider_payment_id=entity.get("id"),
        fee_paise=int(entity.get("fee") or 0),
        tax_paise=int(entity.get("tax") or 0),
    )
    return "PROCESSED"


def handle_addon_webhook_failure(payment: Payment, entity: dict[str, Any]) -> str:
    """A failed gear payment leaves the booking untouched; only the payment is marked."""
    if payment.status == "CAPTURED":
        return "IGNORED"
    payment.status = "FAILED"
    payment.provider_payment_id = entity.get("id") or payment.provider_payment_id
    payment.failure_reason = entity.get("error_description") or entity.get("error_reason")
    return "PROCESSED"
