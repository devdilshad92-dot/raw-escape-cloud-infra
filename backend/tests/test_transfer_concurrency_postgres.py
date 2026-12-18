"""Simultaneous booking transfers under real row locking (PostgreSQL only).

See `test_addons_concurrency_postgres.py` for how to point `TEST_POSTGRES_URL` at a
disposable database whose name ends in `_test`.
"""

import asyncio
import os
import uuid
from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import selectinload

from app.core.exceptions import ConflictError
from app.models import AdminRoleSlug, AdminUser, Base, Batch, Booking, BookingStatus, Trip
from app.schemas.productivity import BookingTransferRequest
from app.services.admin_auth import ensure_default_roles
from app.services.booking_actions import transfer_booking

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="Set TEST_POSTGRES_URL to a disposable *_test PostgreSQL database."
)


@pytest.mark.asyncio
async def test_opposite_direction_transfers_do_not_deadlock() -> None:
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
                slug="transfer-concurrency",
                title="Transfer Concurrency",
                location_summary="Test",
                duration_label="2D/1N",
                base_price_inr=2000,
                cover_image_url="https://example.com/c.jpg",
                cover_image_alt="Cover",
            )
            start = date.today() + timedelta(days=10)
            batch_a = Batch(
                trip=trip,
                batch_code="TX-A",
                start_date=start,
                end_date=start + timedelta(days=1),
                price_inr=2000,
                total_seats=4,
                booked_seats=1,
            )
            batch_b = Batch(
                trip=trip,
                batch_code="TX-B",
                start_date=start + timedelta(days=7),
                end_date=start + timedelta(days=8),
                price_inr=2000,
                total_seats=4,
                booked_seats=1,
            )
            setup.add_all([admin, trip, batch_a, batch_b])
            await setup.flush()
            booking_a = Booking(
                public_reference=f"RE-{uuid.uuid4().hex[:8].upper()}",
                batch_id=batch_a.id,
                status=BookingStatus.CONFIRMED.value,
                seat_count=1,
                unit_price_inr=2000,
                subtotal_inr=2000,
                total_amount_inr=2000,
                upfront_amount_inr=2000,
                balance_due_inr=0,
                lead_name="A",
                lead_email="a@example.com",
                lead_phone="+919800000001",
                confirmed_at=datetime.now(UTC),
            )
            booking_b = Booking(
                public_reference=f"RE-{uuid.uuid4().hex[:8].upper()}",
                batch_id=batch_b.id,
                status=BookingStatus.CONFIRMED.value,
                seat_count=1,
                unit_price_inr=2000,
                subtotal_inr=2000,
                total_amount_inr=2000,
                upfront_amount_inr=2000,
                balance_due_inr=0,
                lead_name="B",
                lead_email="b@example.com",
                lead_phone="+919800000002",
                confirmed_at=datetime.now(UTC),
            )
            setup.add_all([booking_a, booking_b])
            await setup.commit()
            admin_id = admin.id
            ba_id, bb_id = batch_a.id, batch_b.id
            bk_a_id, bk_b_id = booking_a.id, booking_b.id

        async def do_transfer(booking_id: uuid.UUID, target_id: uuid.UUID) -> None:
            async with sessions() as session:
                staff = (
                    await session.execute(
                        select(AdminUser)
                        .options(selectinload(AdminUser.role))
                        .where(AdminUser.id == admin_id)
                    )
                ).scalar_one()
                await transfer_booking(
                    session,
                    booking_id,
                    BookingTransferRequest(target_batch_id=target_id, reason="Swap dates"),
                    admin=staff,
                )

        await asyncio.gather(
            do_transfer(bk_a_id, bb_id),
            do_transfer(bk_b_id, ba_id),
        )

        async with sessions() as check:
            saved_a = await check.get(Batch, ba_id)
            saved_b = await check.get(Batch, bb_id)
            assert saved_a is not None and saved_b is not None
            assert saved_a.booked_seats == 1
            assert saved_b.booked_seats == 1
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()


@pytest.mark.asyncio
async def test_two_transfers_competing_for_last_seat() -> None:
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
                slug="transfer-last-seat",
                title="Transfer Last Seat",
                location_summary="Test",
                duration_label="2D/1N",
                base_price_inr=2000,
                cover_image_url="https://example.com/c.jpg",
                cover_image_alt="Cover",
            )
            start = date.today() + timedelta(days=10)
            src = Batch(
                trip=trip,
                batch_code="SRC-1",
                start_date=start,
                end_date=start + timedelta(days=1),
                price_inr=2000,
                total_seats=4,
                booked_seats=2,
            )
            dst = Batch(
                trip=trip,
                batch_code="DST-1",
                start_date=start + timedelta(days=7),
                end_date=start + timedelta(days=8),
                price_inr=2000,
                total_seats=1,
                booked_seats=0,
            )
            setup.add_all([admin, trip, src, dst])
            await setup.flush()
            bookings = [
                Booking(
                    public_reference=f"RE-{uuid.uuid4().hex[:8].upper()}",
                    batch_id=src.id,
                    status=BookingStatus.CONFIRMED.value,
                    seat_count=1,
                    unit_price_inr=2000,
                    subtotal_inr=2000,
                    total_amount_inr=2000,
                    upfront_amount_inr=2000,
                    balance_due_inr=0,
                    lead_name=f"Guest {i}",
                    lead_email=f"g{i}@example.com",
                    lead_phone=f"+91980000001{i}",
                    confirmed_at=datetime.now(UTC),
                )
                for i in range(2)
            ]
            setup.add_all(bookings)
            await setup.commit()
            admin_id, src_id, dst_id = admin.id, src.id, dst.id
            booking_ids = [b.id for b in bookings]

        async def try_transfer(booking_id: uuid.UUID) -> bool:
            async with sessions() as session:
                staff = (
                    await session.execute(
                        select(AdminUser)
                        .options(selectinload(AdminUser.role))
                        .where(AdminUser.id == admin_id)
                    )
                ).scalar_one()
                try:
                    await transfer_booking(
                        session,
                        booking_id,
                        BookingTransferRequest(target_batch_id=dst_id, reason="Last seat"),
                        admin=staff,
                    )
                    return True
                except ConflictError:
                    return False

        outcomes = await asyncio.gather(*(try_transfer(bid) for bid in booking_ids))
        assert sorted(outcomes) == [False, True]

        async with sessions() as check:
            saved_src = await check.get(Batch, src_id)
            saved_dst = await check.get(Batch, dst_id)
            assert saved_src is not None and saved_dst is not None
            assert (saved_src.booked_seats, saved_dst.booked_seats, saved_dst.status) == (
                1,
                1,
                "FULL",
            )
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()
