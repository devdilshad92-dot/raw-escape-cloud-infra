"""Shared rules for what a refund does to a booking, its seats and its loyalty points."""

import uuid

from sqlalchemy import case, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Batch,
    Booking,
    BookingStatus,
    BookingStatusHistory,
    Payment,
    PaymentPurpose,
    Refund,
)
from app.services.booking import transition_booking_status

TRIP_PURPOSES: frozenset[str] = frozenset(
    {PaymentPurpose.BOOKING.value, PaymentPurpose.BALANCE.value}
)
_HELD_REFUND_STATUSES: frozenset[str] = frozenset({"PENDING", "PROCESSED"})


def allocated_refund_paise(booking: Booking, payment: Payment) -> int:
    """Refunds already requested or processed against one payment."""
    return sum(
        r.amount_paise
        for r in booking.refunds
        if r.payment_id == payment.id and r.status in _HELD_REFUND_STATUSES
    )


def cash_left_paise(booking: Booking) -> int:
    """Real money still held for this booking, gear included: the most that can be refunded.

    Travel credit given and payments that followed moved seats are no longer here to return.
    """
    captured = sum(p.amount_paise for p in booking.payments if p.status == "CAPTURED")
    refunded = sum(r.amount_paise for r in booking.refunds if r.status in _HELD_REFUND_STATUSES)
    return max(0, captured - refunded - booking.credit_issued_paise - booking.moved_out_paise)


def holds_other_money(booking: Booking) -> bool:
    """Travel credit or moved-in payments also paid for this booking."""
    return booking.credit_applied_paise > 0 or booking.moved_in_paise > 0


def captured_trip_payments(booking: Booking) -> list[Payment]:
    return [p for p in booking.payments if p.purpose in TRIP_PURPOSES and p.status == "CAPTURED"]


def refunds_everything(booking: Booking) -> bool:
    """True when pending and processed refunds together cover every trip payment."""
    payments = captured_trip_payments(booking)
    return bool(payments) and not holds_other_money(booking) and all(
        allocated_refund_paise(booking, p) >= p.amount_paise for p in payments
    )


async def release_booked_seats(db: AsyncSession, batch_id: uuid.UUID, seats: int) -> None:
    """Free confirmed seats atomically and reopen a batch that is no longer full."""
    booked = case((Batch.booked_seats >= seats, Batch.booked_seats - seats), else_=0)
    await db.execute(
        update(Batch)
        .where(Batch.id == batch_id)
        .values(
            booked_seats=booked,
            status=case(
                (
                    (Batch.status == "FULL")
                    & (booked + Batch.reserved_seats + Batch.blocked_seats < Batch.total_seats),
                    "OPEN",
                ),
                else_=Batch.status,
            ),
        )
    )


async def settle_processed_refund(
    db: AsyncSession,
    booking: Booking,
    *,
    keep_seats: bool,
    reason: str,
    actor_type: str,
    admin_id: uuid.UUID | None = None,
) -> None:
    """Update a locked booking after a trip refund has actually been paid.

    Returning everything the customer paid cancels the booking and frees its seats, unless
    the refund says the travellers are still coming.
    """
    from app.services.loyalty import (
        return_redeemed_points_for_cancelled_booking,
        reverse_earned_points_for_refund,
    )

    await db.flush()
    await reverse_earned_points_for_refund(db, booking, admin_id=admin_id)

    if booking.status in {BookingStatus.CANCELLED.value, BookingStatus.COMPLETED.value}:
        # Already closed: its seats were freed (or used) then, so only the money changes.
        return

    captured = captured_trip_payments(booking)
    total_captured = sum(p.amount_paise for p in captured)
    total_refunded = int(
        await db.scalar(
            select(func.coalesce(func.sum(Refund.amount_paise), 0)).where(
                Refund.payment_id.in_([p.id for p in captured]), Refund.status == "PROCESSED"
            )
        )
        or 0
    )
    everything_back = (
        total_captured > 0
        and total_refunded >= total_captured
        and not holds_other_money(booking)
    )
    if not everything_back and booking.confirmed_at is None:
        # Never confirmed, so it holds no seats: it stays waiting for the rest of its refund.
        return
    target = (
        BookingStatus.REFUNDED
        if everything_back and not (keep_seats and booking.confirmed_at is not None)
        else BookingStatus.PARTIALLY_REFUNDED
    )
    if booking.status == target.value:
        return
    if target == BookingStatus.REFUNDED and booking.confirmed_at is not None:
        await release_booked_seats(db, booking.batch_id, booking.seat_count)
    transition_booking_status(
        booking,
        target,
        reason=reason,
        actor_type=actor_type,
        actor_id=str(admin_id) if admin_id else None,
    )
    if target == BookingStatus.REFUNDED:
        await return_redeemed_points_for_cancelled_booking(db, booking, admin_id=admin_id)


def restore_after_failed_refund(
    booking: Booking, refund: Refund, *, actor_type: str, actor_id: str | None = None
) -> None:
    """Put a confirmed booking back when its last pending trip refund did not go through."""
    if booking.status != BookingStatus.REFUND_PENDING.value or booking.confirmed_at is None:
        return
    trip_ids = {p.id for p in booking.payments if p.purpose in TRIP_PURPOSES}
    others = [r for r in booking.refunds if r.id != refund.id and r.payment_id in trip_ids]
    if any(r.status == "PENDING" for r in others):
        return
    restored = (
        BookingStatus.PARTIALLY_REFUNDED
        if any(r.status == "PROCESSED" for r in others)
        else BookingStatus.CONFIRMED
    )
    booking.status_history.append(
        BookingStatusHistory(
            from_status=booking.status,
            to_status=restored.value,
            reason=f"Refund {refund.provider_refund_id or ''} failed; restored booking status."
            .replace("  ", " "),
            actor_type=actor_type,
            actor_id=actor_id,
        )
    )
    booking.status = restored.value

