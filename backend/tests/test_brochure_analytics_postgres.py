"""Concurrent brochure download counter upsert test on PostgreSQL only.

Set `TEST_POSTGRES_URL` to a disposable database whose name ends in `_test`.
"""

import asyncio
import os
from collections.abc import AsyncIterator

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.models import Base, BrochureDownloadDaily, Trip
from app.services.brochure_analytics import record_public_brochure_download

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="Set TEST_POSTGRES_URL to a disposable *_test PostgreSQL database."
)

Sessions = async_sessionmaker[AsyncSession]


@pytest_asyncio.fixture
async def sessions() -> AsyncIterator[Sessions]:
    database = make_url(POSTGRES_URL).database or ""
    assert database.endswith("_test"), "Refusing to drop tables outside a *_test database."
    engine = create_async_engine(POSTGRES_URL)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    try:
        yield async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()


@pytest.mark.asyncio
async def test_concurrent_increments_sum_to_twenty(sessions: Sessions) -> None:
    async with sessions() as db:
        trip = Trip(
            slug="pg-brochure-test",
            title="PG Brochure Test",
            location_summary="Western Ghats",
            duration_label="2D/1N",
            difficulty="Moderate",
            base_price_inr=2500,
            cover_image_url="https://example.com/cover.jpg",
            cover_image_alt="Test cover",
            is_published=True,
        )
        db.add(trip)
        await db.commit()
        trip_id = trip.id

    async def increment() -> None:
        async with sessions() as db:
            await record_public_brochure_download(
                db, trip_id=trip_id, edition="DESERT_ROYAL", source="featured"
            )

    await asyncio.gather(*(increment() for _ in range(20)))

    async with sessions() as db:
        rows = (await db.execute(select(BrochureDownloadDaily))).scalars().all()
        assert len(rows) == 1
        assert rows[0].download_count == 20
