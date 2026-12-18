"""Simultaneous overbookings under real row locking (PostgreSQL only).

See `test_addons_concurrency_postgres.py` for how to point `TEST_POSTGRES_URL` at a
disposable database whose name ends in `_test`.
"""

import asyncio
import os
from datetime import date, timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import selectinload

from app.models import AdminRoleSlug, AdminUser, AuditLog, Base, Batch, Booking, Trip
from app.schemas.admin_cms import AdminOfflineBookingCreateRequest
from app.services.admin_auth import ensure_default_roles
from app.services.admin_cms import create_admin_offline_booking

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="Set TEST_POSTGRES_URL to a disposable *_test PostgreSQL database."
)

DESKS = 5
SEATS_EACH = 2


@pytest.mark.asyncio
async def test_simultaneous_overbookings_all_fit_the_raised_capacity() -> None:
    database = make_url(POSTGRES_URL).database or ""
    assert database.endswith("_test"), "Refusing to drop tables outside a *_test database."
    engine = create_async_engine(POSTGRES_URL)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)

    try:
        async with sessions() as setup:
            roles = await ensure_default_roles(setup)
            admin = AdminUser(
                email="ops@rawescape.in",
                full_name="Ops",
                password_hash="unused",
                role_id=roles[AdminRoleSlug.OPERATIONS_MANAGER.value].id,
            )
            trip = Trip(
                slug="overbook-concurrency",
                title="Overbook Concurrency",
                location_summary="Test",
                duration_label="2D/1N",
                base_price_inr=2000,
                cover_image_url="https://example.com/c.jpg",
                cover_image_alt="Cover",
            )
            start = date.today() + timedelta(days=10)
            batch = Batch(
                trip=trip,
                batch_code="OVER-1",
                start_date=start,
                end_date=start + timedelta(days=1),
                price_inr=2000,
                total_seats=1,
            )
            setup.add_all([admin, trip, batch])
            await setup.commit()
            admin_id, batch_id = admin.id, batch.id

        async def book(index: int) -> None:
            async with sessions() as session:
                staff = (
                    await session.execute(
                        select(AdminUser)
                        .options(selectinload(AdminUser.role))
                        .where(AdminUser.id == admin_id)
                    )
                ).scalar_one()
                await create_admin_offline_booking(
                    session,
                    AdminOfflineBookingCreateRequest(
                        batch_id=batch_id,
                        booking_source="PHONE",
                        seat_count=SEATS_EACH,
                        lead_name=f"Guest {index}",
                        lead_phone=f"+91980000010{index}",
                        amount_paid_inr=0,
                        allow_overbook=True,
                    ),
                    admin=staff,
                )

        await asyncio.gather(*(book(i) for i in range(DESKS)))

        async with sessions() as check:
            saved = await check.get(Batch, batch_id)
            assert saved is not None
            seats = DESKS * SEATS_EACH
            assert (saved.booked_seats, saved.total_seats, saved.status) == (seats, seats, "FULL")
            assert await check.scalar(select(func.sum(Booking.seat_count))) == seats
            raises = await check.scalar(
                select(func.count())
                .select_from(AuditLog)
                .where(AuditLog.action == "batch.capacity_raised")
            )
            assert raises == DESKS
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()
