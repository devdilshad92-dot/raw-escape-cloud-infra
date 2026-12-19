"""Simultaneous loyalty redemptions under real row locking (PostgreSQL only).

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

from app.core.exceptions import ConflictError
from app.models import (
    AdminRoleSlug,
    AdminUser,
    Base,
    Batch,
    Booking,
    Customer,
    LoyaltyEntry,
    SiteSettings,
    Trip,
)
from app.schemas.admin_cms import AdminOfflineBookingCreateRequest
from app.services.admin_auth import ensure_default_roles
from app.services.admin_cms import create_admin_offline_booking

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="Set TEST_POSTGRES_URL to a disposable *_test PostgreSQL database."
)

DESKS = 4
PHONE = "+919800001000"


@pytest.mark.asyncio
async def test_the_same_points_cannot_be_spent_twice() -> None:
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
                slug="loyalty-concurrency",
                title="Loyalty Concurrency",
                location_summary="Test",
                duration_label="2D/1N",
                base_price_inr=2000,
                cover_image_url="https://example.com/c.jpg",
                cover_image_alt="Cover",
            )
            start = date.today() + timedelta(days=10)
            batch = Batch(
                trip=trip,
                batch_code="LOY-1",
                start_date=start,
                end_date=start + timedelta(days=1),
                price_inr=2000,
                total_seats=20,
            )
            customer = Customer(phone=PHONE, full_name="Guest", tags=[])
            site = SiteSettings(
                site_title="Raw Escape",
                loyalty_config={"enabled": True, "inr_per_point": 1, "max_redeem_percent": 50},
            )
            setup.add_all([admin, trip, batch, customer, site])
            await setup.flush()
            setup.add(LoyaltyEntry(customer_id=customer.id, kind="ADJUST", points=100))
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
                        seat_count=1,
                        lead_name=f"Guest {index}",
                        lead_phone=PHONE,
                        amount_paid_inr=0,
                        redeem_points=100,
                    ),
                    admin=staff,
                )

        results = await asyncio.gather(
            *(book(i) for i in range(DESKS)), return_exceptions=True
        )
        refused = [item for item in results if item is not None]
        assert len(refused) == DESKS - 1, refused
        assert all(isinstance(item, ConflictError) for item in refused), refused

        async with sessions() as check:
            assert await check.scalar(select(func.sum(LoyaltyEntry.points))) == 0
            assert await check.scalar(select(func.count(Booking.id))) == 1
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()
