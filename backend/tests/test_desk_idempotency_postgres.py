"""Concurrent desk offline booking retries against a disposable PostgreSQL database."""

import asyncio
import os

import pytest
from sqlalchemy import select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.orm import selectinload

from app.models import AdminRoleSlug, AdminUser, Base, Batch, Booking
from app.schemas.admin_cms import AdminOfflineBookingCreateRequest
from app.services.admin_cms import create_admin_offline_booking
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")


@pytest.mark.skipif(not POSTGRES_URL, reason="Requires disposable TEST_POSTGRES_URL")
@pytest.mark.asyncio
async def test_concurrent_desk_bookings_same_key_create_once() -> None:
    assert (make_url(POSTGRES_URL).database or "").endswith("_test")
    engine = create_async_engine(POSTGRES_URL)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
            await conn.run_sync(Base.metadata.create_all)
        async with sessions() as db:
            _trip, batch = await _seed_trip_and_batch(db, total_seats=300, price_inr=3000)
            admin, _headers = await _make_admin(db, AdminRoleSlug.OPERATIONS_MANAGER)
            admin_id = admin.id

        async def submit() -> str:
            async with sessions() as db:
                actor = (
                    await db.execute(
                        select(AdminUser)
                        .options(selectinload(AdminUser.role))
                        .where(AdminUser.id == admin_id)
                    )
                ).scalar_one()
                summary = await create_admin_offline_booking(
                    db,
                    AdminOfflineBookingCreateRequest(
                        batch_id=batch.id,
                        booking_source="WHATSAPP",
                        seat_count=5,
                        lead_name="Concurrent Lead",
                        lead_phone="+919845077777",
                        package_id="pkg-base",
                        amount_paid_inr=5000,
                        payment_method="UPI_DIRECT",
                    ),
                    admin=actor,
                    idempotency_key="same-desk-key-5",
                )
                return str(summary.id)

        ids = await asyncio.gather(*(submit() for _ in range(5)))
        assert len(set(ids)) == 1
        async with sessions() as db:
            bookings = list((await db.scalars(select(Booking))).all())
            assert len(bookings) == 1
            assert bookings[0].seat_count == 5
            assert (await db.get(Batch, batch.id)).booked_seats == 5
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()
