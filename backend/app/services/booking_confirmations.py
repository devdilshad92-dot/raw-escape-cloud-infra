"""WhatsApp booking confirmations after a verified online payment, sent once per booking.

Runs from the reservation worker, never inside a payment request: a slow or failing provider
cannot hold booking locks or delay a payment webhook. Off until WhatsApp is configured.
"""

from datetime import UTC, datetime, timedelta

from sqlalchemy import exists, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.integrations.whatsapp.client import NotificationGateway, NotificationResult
from app.models import (
    Booking,
    BookingStatus,
    Customer,
    MessageLog,
    MessageStatus,
    Payment,
    PaymentPurpose,
)
from app.services.follow_up_consent import booking_reminder_block
from app.services.outbound_messages import send_once

_KEY = "booking_confirmation"
# Turning WhatsApp on must not message people about bookings they confirmed long ago.
_WINDOW = timedelta(hours=6)
_MAX_PER_PASS = 50


async def send_booking_confirmations(db: AsyncSession, *, notifier: NotificationGateway) -> int:
    """Message recent bookings confirmed by a captured gateway payment; returns how many."""
    from app.services.customers import resolve_active_customer

    ids = (
        await db.scalars(
            select(Booking.id)
            .where(
                Booking.status == BookingStatus.CONFIRMED.value,
                Booking.whatsapp_opt_in.is_(True),
                Booking.confirmed_at >= datetime.now(UTC) - _WINDOW,
                exists().where(
                    Payment.booking_id == Booking.id,
                    Payment.provider == "razorpay",
                    Payment.purpose == PaymentPurpose.BOOKING.value,
                    Payment.status == "CAPTURED",
                ),
                ~exists().where(
                    MessageLog.booking_id == Booking.id,
                    MessageLog.idempotency_key.like(f"{_KEY}:%"),
                ),
            )
            .order_by(Booking.confirmed_at)
            .limit(_MAX_PER_PASS)
        )
    ).all()
    sent = 0
    for booking_id in ids:
        # Read again: the booking may have been cancelled while earlier messages were sent.
        booking = await db.get(Booking, booking_id, populate_existing=True)
        if booking is None or booking.status != BookingStatus.CONFIRMED.value:
            continue
        customer = None
        if booking.customer_id is not None:
            customer = await db.get(Customer, booking.customer_id, populate_existing=True)
            if customer is not None:
                customer = await resolve_active_customer(db, customer)
        if booking_reminder_block(booking, customer) is not None:
            continue

        async def _send(booking: Booking = booking) -> NotificationResult:
            return await notifier.send_booking_confirmation(booking)

        row, sent_now = await send_once(
            db,
            key=f"{_KEY}:{booking.id}",
            send=_send,
            customer_id=customer.id if customer else None,
            booking_id=booking.id,
        )
        sent += sent_now and row.status == MessageStatus.SENT.value
    return sent
