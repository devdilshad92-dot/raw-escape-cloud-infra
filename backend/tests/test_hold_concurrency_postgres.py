"""Concurrent group checkout retries against a disposable PostgreSQL database."""

import asyncio
import os

import pytest
from sqlalchemy import select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.exceptions import ConflictError
from app.models import Base, Batch, Booking
from app.schemas.booking import BookingCreateRequest
from app.services.booking import create_seat_reservation
from tests.test_bookings import _create_open_batch

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")


@pytest.mark.skipif(not POSTGRES_URL, reason="Requires disposable TEST_POSTGRES_URL")
@pytest.mark.parametrize("same_key", [True, False])
@pytest.mark.asyncio
async def test_group_checkout_retries_hold_seats_once(same_key: bool) -> None:
    assert (make_url(POSTGRES_URL).database or "").endswith("_test")
    engine = create_async_engine(POSTGRES_URL)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
            await conn.run_sync(Base.metadata.create_all)
        async with sessions() as db:
            batch = await _create_open_batch(db, total_seats=10, booked_seats=0)

        async def reserve(index: int) -> str:
            async with sessions() as db:
                try:
                    _, created = await create_seat_reservation(
                        db,
                        BookingCreateRequest(
                            batch_id=batch.id,
                            seat_count=3,
                            lead_name="Test Walker",
                            lead_email="group@example.com",
                            lead_phone="+919845000001",
                        ),
                        idempotency_key=f"group-retry-{0 if same_key else index}",
                        client_ip=f"192.0.2.{index}",
                    )
                    return "created" if created else "replayed"
                except ConflictError:
                    return "conflict"

        outcomes = await asyncio.gather(reserve(1), reserve(2))
        assert sorted(outcomes) == sorted(["created", "replayed" if same_key else "conflict"])
        async with sessions() as db:
            assert (await db.scalars(select(Booking))).one().seat_count == 3
            assert (await db.get(Batch, batch.id)).reserved_seats == 3
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()
