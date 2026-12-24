"""Booking confirmations: only after a captured online payment, with consent, and once."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.integrations.whatsapp.client import NotificationResult
from app.models import Booking, Customer, MessageLog, Payment
from app.services.booking_confirmations import send_booking_confirmations
from tests.test_booking_actions import _seed_booking
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch


class _Notifier:
    def __init__(self, *, fail: bool = False) -> None:
        self.sent: list[str] = []
        self.fail = fail

    async def send_booking_confirmation(self, booking: Booking) -> NotificationResult:
        self.sent.append(booking.lead_name)
        if self.fail:
            raise RuntimeError("provider down")
        return NotificationResult(
            sent=True,
            channel="whatsapp",
            template_name="t",
            provider_message_id=f"wamid.{uuid.uuid4().hex}",
        )

    async def send_waitlist_seats_available(self, *args: Any, **kwargs: Any) -> NotificationResult:
        raise AssertionError("not used")


async def _paid(
    db: AsyncSession, batch: Any, name: str, *, provider: str = "razorpay", state: str = "CAPTURED"
) -> Booking:
    booking = await _seed_booking(db, batch, lead_name=name)
    booking.whatsapp_opt_in = True
    db.add(
        Payment(
            booking_id=booking.id,
            provider=provider,
            provider_order_id=f"order_{uuid.uuid4().hex}",
            amount_paise=600000,
            status=state,
        )
    )
    return booking


@pytest.mark.asyncio
async def test_confirms_only_verified_consenting_recent_bookings_once(
    db_session: AsyncSession,
) -> None:
    _, batch = await _seed_trip_and_batch(db_session)
    batch.total_seats = 60
    await _paid(db_session, batch, "Paid Online")
    await _paid(db_session, batch, "Not Captured", state="CREATED")
    await _paid(db_session, batch, "Paid Cash", provider="offline")
    (await _paid(db_session, batch, "No Consent")).whatsapp_opt_in = False
    (await _paid(db_session, batch, "Cancelled")).status = "CANCELLED"
    (await _paid(db_session, batch, "Long Ago")).confirmed_at = datetime.now(UTC) - timedelta(
        days=2
    )
    stopped = Customer(
        phone="+919800000071", full_name="Stopped", marketing_consent_source="WHATSAPP_STOP"
    )
    db_session.add(stopped)
    await db_session.flush()
    (await _paid(db_session, batch, "Stopped")).customer_id = stopped.id
    await db_session.commit()

    notifier = _Notifier()
    assert await send_booking_confirmations(db_session, notifier=notifier) == 1
    assert await send_booking_confirmations(db_session, notifier=notifier) == 0
    assert notifier.sent == ["Paid Online"]


@pytest.mark.asyncio
async def test_failed_confirmation_is_recorded_and_leaves_the_booking_confirmed(
    db_session: AsyncSession,
) -> None:
    _, batch = await _seed_trip_and_batch(db_session)
    booking_id = (await _paid(db_session, batch, "Paid Online")).id
    await db_session.commit()
    notifier = _Notifier(fail=True)
    assert await send_booking_confirmations(db_session, notifier=notifier) == 0
    assert await send_booking_confirmations(db_session, notifier=notifier) == 0
    # The outcome of a broken send is unknown, so it is never repeated automatically.
    assert len(notifier.sent) == 1
    row = (await db_session.scalars(select(MessageLog))).one()
    assert (row.status, row.failure_code, row.booking_id) == ("FAILED", "send_error", booking_id)
    booking = await db_session.get(Booking, booking_id, populate_existing=True)
    assert booking is not None and booking.status == "CONFIRMED"


@pytest.mark.asyncio
async def test_worker_claims_nothing_until_whatsapp_is_configured(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    from sqlalchemy.ext.asyncio import async_sessionmaker

    from app.workers import reservation_expiry

    _, batch = await _seed_trip_and_batch(db_session)
    await _paid(db_session, batch, "Paid Online")
    await db_session.commit()
    monkeypatch.setattr(
        reservation_expiry,
        "AsyncSessionLocal",
        async_sessionmaker(db_session.bind, expire_on_commit=False, autoflush=False),
    )
    settings = reservation_expiry.get_settings().model_copy(
        update={"whatsapp_phone_number_id": "", "whatsapp_access_token": ""}
    )
    monkeypatch.setattr(reservation_expiry, "get_settings", lambda: settings)
    notifier = _Notifier()
    await reservation_expiry.expire_stale_reservations_once(notifier=notifier)
    assert notifier.sent == []
    assert (await db_session.scalars(select(MessageLog))).all() == []

    settings.whatsapp_phone_number_id = "1"
    settings.whatsapp_access_token = "test-token"
    await reservation_expiry.expire_stale_reservations_once(notifier=notifier)
    assert notifier.sent == ["Paid Online"]
