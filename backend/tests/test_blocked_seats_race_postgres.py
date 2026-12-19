"""PostgreSQL race tests for blocked seats vs concurrent bookings."""

import asyncio
import os
from datetime import date, timedelta

import pytest
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.exceptions import ConflictError
from app.models import AdminRole, AdminRoleSlug, AdminUser, Base, Batch, SiteSettings, Trip
from app.schemas.admin_cms import AdminBatchUpdateRequest
from app.schemas.booking import BookingCreateRequest
from app.services.admin_cms import update_admin_batch
from app.services.booking import create_seat_reservation

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="Set TEST_POSTGRES_URL to a disposable *_test PostgreSQL database."
)


@pytest.mark.asyncio
async def test_two_bookings_for_last_unblocked_seat() -> None:
    database = make_url(POSTGRES_URL).database or ""
    assert database.endswith("_test"), "Refusing to drop tables outside a *_test database."
    engine = create_async_engine(POSTGRES_URL)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)

    try:
        async with sessions() as setup:
            setup.add(SiteSettings(site_title="Raw Escape", tagline="Treks"))
            trip = Trip(
                slug="blk-race-trek",
                title="Block Race Trek",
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
                batch_code="BR-1",
                start_date=start,
                end_date=start + timedelta(days=1),
                price_inr=3000,
                total_seats=5,
                booked_seats=2,
                blocked_seats=2,  # exactly 1 seat unblocked
                status="OPEN",
                is_published=True,
            )
            setup.add_all([trip, batch])
            await setup.commit()
            batch_id = batch.id

        async def book(idx: int) -> bool:
            async with sessions() as s:
                try:
                    await create_seat_reservation(
                        s,
                        BookingCreateRequest(
                            batch_id=batch_id,
                            seat_count=1,
                            lead_name=f"Guest {idx}",
                            lead_email=f"g{idx}@example.com",
                            lead_phone=f"+91987654321{idx}",
                        ),
                    )
                    return True
                except ConflictError:
                    return False

        results = await asyncio.gather(book(1), book(2))
        assert sorted(results) == [False, True]

        async with sessions() as check:
            saved = await check.get(Batch, batch_id)
            assert saved is not None
            assert saved.reserved_seats == 1
            assert saved.blocked_seats == 2
            assert saved.seats_left == 0
            assert saved.status == "FULL"
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()


@pytest.mark.asyncio
async def test_block_seats_vs_booking_at_the_same_time() -> None:
    database = make_url(POSTGRES_URL).database or ""
    assert database.endswith("_test"), "Refusing to drop tables outside a *_test database."
    engine = create_async_engine(POSTGRES_URL)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)

    try:
        async with sessions() as setup:
            setup.add(SiteSettings(site_title="Raw Escape", tagline="Treks"))
            role = AdminRole(
                slug=AdminRoleSlug.OPERATIONS_MANAGER.value,
                name="Ops",
                permissions=[],
            )
            admin = AdminUser(
                email="ops-race@example.com",
                full_name="Ops Race",
                password_hash="not-used",
                role=role,
                is_active=True,
            )
            trip = Trip(
                slug="blk-vs-book",
                title="Block vs Book",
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
                batch_code="BR-2",
                start_date=start,
                end_date=start + timedelta(days=1),
                price_inr=3000,
                total_seats=5,
                booked_seats=4,
                blocked_seats=0,  # exactly 1 seat free
                status="OPEN",
                is_published=True,
            )
            setup.add_all([role, admin, trip, batch])
            await setup.commit()
            batch_id = batch.id
            admin_id = admin.id

        async def do_book() -> bool:
            async with sessions() as s:
                try:
                    await create_seat_reservation(
                        s,
                        BookingCreateRequest(
                            batch_id=batch_id,
                            seat_count=1,
                            lead_name="Racer",
                            lead_email="racer@example.com",
                            lead_phone="+919876543220",
                        ),
                    )
                    return True
                except ConflictError:
                    return False

        async def do_block() -> bool:
            async with sessions() as s:
                actor = await s.get(AdminUser, admin_id)
                assert actor is not None
                try:
                    await update_admin_batch(
                        s,
                        batch_id,
                        AdminBatchUpdateRequest(blocked_seats=1),
                        admin=actor,
                    )
                    return True
                except ConflictError:
                    return False

        results = await asyncio.gather(do_book(), do_block())
        assert sorted(results) == [False, True]

        async with sessions() as check:
            saved = await check.get(Batch, batch_id)
            assert saved is not None
            assert saved.booked_seats + saved.reserved_seats + saved.blocked_seats == 5
            assert saved.seats_left == 0
            assert saved.status == "FULL"
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()
