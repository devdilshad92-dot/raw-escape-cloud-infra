"""PostgreSQL concurrency tests for waitlist offers (skipped without TEST_POSTGRES_URL)."""

import asyncio
import os
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.exceptions import ConflictError
from app.integrations.whatsapp.client import NotificationResult
from app.models import Batch, BatchWaitlistEntry, Booking, Trip
from app.models.base import Base
from app.services.waitlist import accept_offer, expire_waitlist_offers, make_offers_for_batch

PG_URL = os.getenv("TEST_POSTGRES_URL")

pytestmark = pytest.mark.skipif(not PG_URL, reason="TEST_POSTGRES_URL is not set")


class _StubNotifier:
    async def send_booking_confirmation(self, booking: Any) -> NotificationResult:
        raise AssertionError("not used")

    async def send_waitlist_seats_available(
        self,
        entry: BatchWaitlistEntry,
        *,
        trip_title: str,
        batch_code: str,
        seats_left: int,
        offer_url: str | None = None,
    ) -> NotificationResult:
        return NotificationResult(
            sent=False,
            channel="whatsapp",
            template_name="waitlist_seats_available_v1",
            skipped_reason="whatsapp_unconfigured",
        )


@pytest.mark.asyncio
async def test_concurrent_make_offers_grants_single_offer() -> None:
    assert PG_URL is not None
    engine = create_async_engine(PG_URL)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)

    try:
        async with factory() as seed:
            trip = Trip(
                slug=f"race-waitlist-{os.urandom(4).hex()}",
                title="Race Trek",
                location_summary="Western Ghats",
                duration_label="2D/1N",
                difficulty="Moderate",
                base_price_inr=2500,
                cover_image_url="https://example.com/c.jpg",
                cover_image_alt="Cover",
                is_published=True,
            )
            batch = Batch(
                trip=trip,
                batch_code="RACE-01",
                start_date=date.today() + timedelta(days=10),
                end_date=date.today() + timedelta(days=11),
                price_inr=2500,
                total_seats=2,
                booked_seats=1,
                reserved_seats=0,
                status="OPEN",
                is_published=True,
            )
            e1 = BatchWaitlistEntry(
                batch=batch,
                name="One",
                email="one@example.com",
                phone="+919800000001",
                seats_requested=1,
                created_at=datetime.now(UTC) - timedelta(minutes=10),
            )
            e2 = BatchWaitlistEntry(
                batch=batch,
                name="Two",
                email="two@example.com",
                phone="+919800000002",
                seats_requested=1,
                created_at=datetime.now(UTC) - timedelta(minutes=5),
            )
            seed.add_all([trip, batch, e1, e2])
            await seed.commit()
            batch_id = batch.id

        async def _run() -> int:
            async with factory() as sess:
                offered = await make_offers_for_batch(sess, batch_id, notifier=_StubNotifier())
                return len(offered)

        results = await asyncio.gather(_run(), _run())
        assert sum(results) == 1

        async with factory() as verify:
            b = await verify.get(Batch, batch_id)
            assert b is not None
            assert b.reserved_seats == 1
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_concurrent_accept_and_expire_never_negative_or_double_counted() -> None:
    assert PG_URL is not None
    engine = create_async_engine(PG_URL)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)

    try:
        async with factory() as seed:
            trip = Trip(
                slug=f"race-accept-{os.urandom(4).hex()}",
                title="Race Accept Trek",
                location_summary="Western Ghats",
                duration_label="2D/1N",
                difficulty="Moderate",
                base_price_inr=2500,
                cover_image_url="https://example.com/c.jpg",
                cover_image_alt="Cover",
                is_published=True,
            )
            batch = Batch(
                trip=trip,
                batch_code="RACE-02",
                start_date=date.today() + timedelta(days=10),
                end_date=date.today() + timedelta(days=11),
                price_inr=2500,
                total_seats=2,
                booked_seats=1,
                reserved_seats=0,
                status="OPEN",
                is_published=True,
            )
            entry = BatchWaitlistEntry(
                batch=batch,
                name="One",
                email="one@example.com",
                phone="+919800000001",
                seats_requested=1,
            )
            seed.add_all([trip, batch, entry])
            await seed.commit()
            batch_id = batch.id
            entry_id = entry.id

        async with factory() as setup:
            offered = await make_offers_for_batch(setup, batch_id, notifier=_StubNotifier())
            token = offered[0][1]

        async def _try_accept() -> str:
            async with factory() as sess:
                try:
                    await accept_offer(sess, token)
                    return "accepted"
                except ConflictError:
                    return "conflict"

        async def _try_expire() -> int:
            async with factory() as sess:
                return await expire_waitlist_offers(sess, now=datetime.now(UTC) + timedelta(days=2))

        accept_outcome, expired_count = await asyncio.gather(_try_accept(), _try_expire())
        async with factory() as verify:
            b = await verify.get(Batch, batch_id)
            e = await verify.get(BatchWaitlistEntry, entry_id)
            assert b is not None and e is not None
            assert b.reserved_seats >= 0
            # expire_waitlist_offers sweeps every batch, so its count can include offers
            # left by other tests in this database; judge this batch by its own rows.
            assert expired_count >= 0
            held_by_bookings = (
                await verify.execute(
                    select(func.coalesce(func.sum(Booking.seat_count), 0)).where(
                        Booking.batch_id == batch_id, Booking.status == "RESERVED"
                    )
                )
            ).scalar_one()
            if accept_outcome == "accepted":
                assert e.offer_status == "ACCEPTED"
                assert held_by_bookings == 1
            else:
                assert e.offer_status == "EXPIRED"
                assert held_by_bookings == 0
            # Every held seat is counted exactly once: by a booking, never also by the offer.
            assert b.reserved_seats == held_by_bookings
    finally:
        await engine.dispose()
