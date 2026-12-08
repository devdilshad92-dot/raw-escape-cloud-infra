from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import (
    Batch,
    Booking,
    BookingStatus,
    BookingStatusHistory,
    Payment,
    Refund,
    Traveler,
    Trip,
    WebhookEvent,
)


async def _create_sample_batch(db: AsyncSession) -> Batch:
    trip = Trip(
        slug="netravathi-peak",
        title="Netravathi Peak Trek",
        location_summary="Chikmagalur, Western Ghats",
        duration_label="2D/1N",
        difficulty="Moderate",
        base_price_inr=2599,
        cover_image_url="https://example.com/netravathi.jpg",
        cover_image_alt="Netravathi Peak",
    )
    batch = Batch(
        trip=trip,
        batch_code="Batch #38",
        start_date=date.today() + timedelta(days=5),
        end_date=date.today() + timedelta(days=6),
        price_inr=2599,
        total_seats=20,
        booked_seats=10,
        reserved_seats=0,
    )
    db.add_all([trip, batch])
    await db.flush()
    return batch


@pytest.mark.asyncio
async def test_booking_travelers_payment_refund_and_history_persistence(
    db_session: AsyncSession,
) -> None:
    batch = await _create_sample_batch(db_session)

    booking = Booking(
        public_reference="RE-9F4K2M8X",
        batch_id=batch.id,
        idempotency_key="idem-req-001",
        status=BookingStatus.RESERVED.value,
        seat_count=2,
        unit_price_inr=2599,
        total_amount_inr=5198,
        lead_name="Arjun Nair",
        lead_email="arjun@example.com",
        lead_phone="+919845000001",
        pickup_point="Indiranagar",
        whatsapp_opt_in=True,
        reserved_until=datetime.now(UTC) + timedelta(minutes=15),
    )
    booking.travelers.append(
        Traveler(full_name="Arjun Nair", age=27, gender="Male", phone="+919845000001")
    )
    booking.travelers.append(
        Traveler(full_name="Meera Menon", age=26, gender="Female", phone="+919845000002")
    )
    booking.status_history.append(
        BookingStatusHistory(
            from_status=None,
            to_status=BookingStatus.RESERVED.value,
            reason="Seats held for checkout",
            actor_type="customer",
        )
    )
    db_session.add(booking)
    await db_session.flush()

    payment = Payment(
        booking_id=booking.id,
        provider_order_id="order_RzpTest001",
        provider_payment_id="pay_RzpTest001",
        amount_paise=519800,
        status="CAPTURED",
        signature_verified=True,
        captured_at=datetime.now(UTC),
    )
    db_session.add(payment)
    await db_session.flush()

    refund = Refund(
        booking_id=booking.id,
        payment_id=payment.id,
        provider_refund_id="rfnd_RzpTest001",
        amount_paise=259900,
        status="PROCESSED",
        reason="One traveler cancelled",
        processed_at=datetime.now(UTC),
    )
    webhook = WebhookEvent(
        provider="razorpay",
        event_id="evt_rzp_001",
        event_type="payment.captured",
        payload_sha256="a" * 64,
        status="PROCESSED",
    )
    db_session.add_all([refund, webhook])
    await db_session.commit()

    loaded = await db_session.scalar(
        select(Booking)
        .options(
            selectinload(Booking.travelers),
            selectinload(Booking.status_history),
            selectinload(Booking.payments),
            selectinload(Booking.refunds),
        )
        .where(Booking.public_reference == "RE-9F4K2M8X")
    )
    assert loaded is not None
    assert len(loaded.travelers) == 2
    assert len(loaded.status_history) == 1
    assert loaded.payments[0].amount_paise == 519800
    assert loaded.refunds[0].amount_paise == 259900


@pytest.mark.asyncio
async def test_webhook_event_idempotency_and_positive_seat_constraints(
    db_session: AsyncSession,
) -> None:
    batch = await _create_sample_batch(db_session)

    invalid_booking = Booking(
        public_reference="RE-INVALID1",
        batch_id=batch.id,
        seat_count=0,
        unit_price_inr=2599,
        total_amount_inr=0,
        lead_name="Test",
        lead_email="test@example.com",
        lead_phone="+910000000000",
    )
    db_session.add(invalid_booking)
    with pytest.raises(IntegrityError):
        await db_session.commit()
    await db_session.rollback()

    ev1 = WebhookEvent(
        provider="razorpay",
        event_id="evt_dup_123",
        event_type="payment.captured",
        payload_sha256="b" * 64,
    )
    ev2 = WebhookEvent(
        provider="razorpay",
        event_id="evt_dup_123",
        event_type="payment.captured",
        payload_sha256="b" * 64,
    )
    db_session.add(ev1)
    await db_session.commit()
    db_session.add(ev2)
    with pytest.raises(IntegrityError):
        await db_session.commit()
    await db_session.rollback()

