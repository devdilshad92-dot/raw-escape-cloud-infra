"""Simultaneous payment webhook, verify, and expiry races under real row locking (PostgreSQL only).

See `test_overbook_concurrency_postgres.py` for how to point `TEST_POSTGRES_URL` at a
disposable database whose name ends in `_test`.
"""

import asyncio
import hashlib
import hmac
import json
import os
import uuid
from collections.abc import Generator
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.models import Base, Batch, Booking, BookingStatus, Payment, SiteSettings, Trip
from app.schemas.booking import BookingCreateRequest
from app.schemas.payment import PaymentVerifyRequest
from app.services.booking import create_seat_reservation, release_expired_reservations
from app.services.payment import (
    create_payment_order,
    process_razorpay_webhook,
    verify_payment_callback,
)

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="Set TEST_POSTGRES_URL to a disposable *_test PostgreSQL database."
)


class _RaceGateway:
    def __init__(self) -> None:
        self.counter = 0
        self.payments: dict[str, dict[str, Any]] = {}

    async def create_order(
        self,
        *,
        amount_paise: int,
        currency: str,
        receipt: str,
        notes: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        self.counter += 1
        return {
            "id": f"order_race_{self.counter}_{uuid.uuid4().hex[:6]}",
            "amount": amount_paise,
            "currency": currency,
        }

    async def fetch_payment(self, payment_id: str) -> dict[str, Any]:
        return self.payments[payment_id]


@pytest.fixture(autouse=True)
def razorpay_secrets(monkeypatch: pytest.MonkeyPatch) -> Generator[None, None, None]:
    """Use fixed test secrets, so signatures never depend on a developer's .env file."""
    monkeypatch.setenv("RAZORPAY_KEY_SECRET", "rzp_test_secret_123")
    monkeypatch.setenv("RAZORPAY_WEBHOOK_SECRET", "rzp_webhook_secret_123")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def _sign_checkout(order_id: str, payment_id: str) -> str:
    secret = get_settings().razorpay_key_secret.encode("utf-8")
    return hmac.new(secret, f"{order_id}|{payment_id}".encode(), hashlib.sha256).hexdigest()


def _sign_webhook(raw_body: bytes) -> str:
    secret = get_settings().razorpay_webhook_secret.encode("utf-8")
    return hmac.new(secret, raw_body, hashlib.sha256).hexdigest()


@pytest.mark.asyncio
async def test_webhook_and_verify_at_the_same_time() -> None:
    database = make_url(POSTGRES_URL).database or ""
    assert database.endswith("_test"), "Refusing to drop tables outside a *_test database."
    engine = create_async_engine(POSTGRES_URL)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)

    try:
        gw = _RaceGateway()
        async with sessions() as setup:
            setup.add(SiteSettings(site_title="Raw Escape", tagline="Treks"))
            trip = Trip(
                slug="race-trek",
                title="Race Trek",
                location_summary="Test",
                duration_label="2D/1N",
                base_price_inr=3000,
                cover_image_url="https://example.com/c.jpg",
                cover_image_alt="Cover",
                is_published=True,
            )
            start = date.today() + timedelta(days=10)
            batch = Batch(
                trip=trip,
                batch_code="RACE-1",
                start_date=start,
                end_date=start + timedelta(days=1),
                price_inr=3000,
                total_seats=5,
                status="OPEN",
                is_published=True,
            )
            setup.add_all([trip, batch])
            await setup.commit()
            batch_id = batch.id

            created, _ = await create_seat_reservation(
                setup,
                BookingCreateRequest(
                    batch_id=batch_id,
                    seat_count=2,
                    lead_name="Asha",
                    lead_email="asha@example.com",
                    lead_phone="+919876543210",
                ),
            )
            token = created.lookup_token or ""
            order = await create_payment_order(
                setup,
                booking_reference=created.public_reference,
                gateway=gw,
                lookup_token=token,
            )
            pid = f"pay_race_{uuid.uuid4().hex[:8]}"
            gw.payments[pid] = {
                "id": pid,
                "status": "captured",
                "order_id": order.order_id,
                "amount": order.amount_paise,
                "currency": "INR",
            }
            ref = created.public_reference
            order_id = order.order_id
            amount = order.amount_paise

        raw = json.dumps(
            {
                "event": "payment.captured",
                "payload": {
                    "payment": {
                        "entity": {
                            "id": pid,
                            "order_id": order_id,
                            "amount": amount,
                            "currency": "INR",
                        }
                    }
                },
            }
        ).encode("utf-8")
        sig = _sign_webhook(raw)

        async def run_webhook() -> None:
            async with sessions() as s:
                await process_razorpay_webhook(
                    s, raw_body=raw, signature=sig, event_id_header=f"evt_{uuid.uuid4().hex}"
                )

        async def run_verify() -> None:
            async with sessions() as s:
                await verify_payment_callback(
                    s,
                    payload=PaymentVerifyRequest(
                        booking_reference=ref,
                        razorpay_order_id=order_id,
                        razorpay_payment_id=pid,
                        razorpay_signature=_sign_checkout(order_id, pid),
                    ),
                    gateway=gw,
                    lookup_token=token,
                )

        await asyncio.gather(run_webhook(), run_verify())

        async with sessions() as check:
            saved_batch = await check.get(Batch, batch_id)
            assert saved_batch is not None
            assert (saved_batch.reserved_seats, saved_batch.booked_seats) == (0, 2)
            booking = await check.scalar(select(Booking).where(Booking.public_reference == ref))
            assert booking is not None
            assert booking.status == BookingStatus.CONFIRMED.value
            pay = await check.scalar(select(Payment).where(Payment.provider_order_id == order_id))
            assert pay is not None and pay.status == "CAPTURED"
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()


@pytest.mark.asyncio
async def test_capture_and_expiry_at_the_same_time() -> None:
    database = make_url(POSTGRES_URL).database or ""
    assert database.endswith("_test"), "Refusing to drop tables outside a *_test database."
    engine = create_async_engine(POSTGRES_URL)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)

    try:
        gw = _RaceGateway()
        async with sessions() as setup:
            setup.add(SiteSettings(site_title="Raw Escape", tagline="Treks"))
            trip = Trip(
                slug="race-expiry-trek",
                title="Race Expiry Trek",
                location_summary="Test",
                duration_label="2D/1N",
                base_price_inr=3000,
                cover_image_url="https://example.com/c.jpg",
                cover_image_alt="Cover",
                is_published=True,
            )
            start = date.today() + timedelta(days=10)
            batch = Batch(
                trip=trip,
                batch_code="RACE-2",
                start_date=start,
                end_date=start + timedelta(days=1),
                price_inr=3000,
                total_seats=5,
                status="OPEN",
                is_published=True,
            )
            setup.add_all([trip, batch])
            await setup.commit()
            batch_id = batch.id

            created, _ = await create_seat_reservation(
                setup,
                BookingCreateRequest(
                    batch_id=batch_id,
                    seat_count=2,
                    lead_name="Asha",
                    lead_email="asha@example.com",
                    lead_phone="+919876543210",
                ),
            )
            token = created.lookup_token or ""
            order = await create_payment_order(
                setup,
                booking_reference=created.public_reference,
                gateway=gw,
                lookup_token=token,
            )
            booking = await setup.scalar(
                select(Booking).where(Booking.public_reference == created.public_reference)
            )
            assert booking is not None
            booking.reserved_until = datetime.now(UTC) - timedelta(seconds=5)
            await setup.commit()

            pid = f"pay_exp_{uuid.uuid4().hex[:8]}"
            ref = created.public_reference
            order_id = order.order_id
            amount = order.amount_paise

        raw = json.dumps(
            {
                "event": "payment.captured",
                "payload": {
                    "payment": {
                        "entity": {
                            "id": pid,
                            "order_id": order_id,
                            "amount": amount,
                            "currency": "INR",
                        }
                    }
                },
            }
        ).encode("utf-8")
        sig = _sign_webhook(raw)

        async def run_capture() -> None:
            async with sessions() as s:
                await process_razorpay_webhook(
                    s, raw_body=raw, signature=sig, event_id_header=f"evt_{uuid.uuid4().hex}"
                )

        async def run_expiry() -> None:
            async with sessions() as s:
                await release_expired_reservations(s, batch_id=batch_id)

        await asyncio.gather(run_capture(), run_expiry())

        async with sessions() as check:
            saved_batch = await check.get(Batch, batch_id)
            assert saved_batch is not None
            booking = await check.scalar(select(Booking).where(Booking.public_reference == ref))
            assert booking is not None
            # Capacity remains available, so either order finishes CONFIRMED with (0, 2).
            assert booking.status == BookingStatus.CONFIRMED.value
            assert (saved_batch.reserved_seats, saved_batch.booked_seats) == (0, 2)
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()
