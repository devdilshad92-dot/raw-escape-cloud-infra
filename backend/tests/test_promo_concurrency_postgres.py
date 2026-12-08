"""Promo usage limits under real row locking (PostgreSQL only).

SQLite ignores `SELECT ... FOR UPDATE`, so this test runs only when `TEST_POSTGRES_URL`
points at a disposable PostgreSQL database whose name ends in `_test`. It creates and drops
every table in that database. Example:

    docker exec raw-escape-postgres psql -U postgres -c "CREATE DATABASE raw_escape_test"
    TEST_POSTGRES_URL=postgresql+asyncpg://postgres:postgres@localhost:5432/raw_escape_test \\
        pytest tests/test_promo_concurrency_postgres.py
"""

import asyncio
import os
from datetime import date, timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.models import Base, Batch, Booking, PromoCode, Trip
from app.schemas.booking import BookingCreateRequest
from app.services.booking import create_seat_reservation
from app.services.pricing import PromoCodeError

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="Set TEST_POSTGRES_URL to a disposable *_test PostgreSQL database."
)


@pytest.mark.asyncio
async def test_concurrent_reservations_cannot_exceed_promo_max_uses() -> None:
    database = make_url(POSTGRES_URL).database or ""
    assert database.endswith("_test"), "Refusing to drop tables outside a *_test database."

    engine = create_async_engine(POSTGRES_URL)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)

    try:
        async with sessions() as setup:
            trip = Trip(
                slug="concurrency-trek",
                title="Concurrency Trek",
                location_summary="Test",
                duration_label="1D",
                base_price_inr=1000,
                cover_image_url="https://example.com/c.jpg",
                cover_image_alt="Cover",
            )
            # One batch per attempt: the batch row lock must not be what serializes them.
            batches = [
                Batch(
                    trip=trip,
                    batch_code=f"CONC-{index:02d}",
                    start_date=date.today() + timedelta(days=5 + index),
                    end_date=date.today() + timedelta(days=6 + index),
                    price_inr=1000,
                    total_seats=50,
                    status="OPEN",
                    is_published=True,
                )
                for index in range(6)
            ]
            setup.add_all(
                [
                    trip,
                    *batches,
                    PromoCode(code="LASTONE", discount_type="FLAT", discount_value=100, max_uses=1),
                ]
            )
            await setup.commit()
            batch_ids = [b.id for b in batches]

        async def attempt(index: int) -> str:
            async with sessions() as session:
                try:
                    await create_seat_reservation(
                        session,
                        BookingCreateRequest(
                            batch_id=batch_ids[index],
                            seat_count=1,
                            lead_name=f"Trekker {index}",
                            lead_email=f"trekker{index}@example.com",
                            lead_phone="+919800000000",
                            promo_code="LASTONE",
                        ),
                        client_ip=f"10.0.1.{index}",
                    )
                    return "reserved"
                except PromoCodeError:
                    return "rejected"

        results = await asyncio.gather(*(attempt(i) for i in range(6)))
        assert sorted(results) == ["rejected"] * 5 + ["reserved"]

        async with sessions() as verify:
            used = await verify.scalar(
                select(func.count(Booking.id)).where(Booking.promo_code == "LASTONE")
            )
            assert used == 1
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()
