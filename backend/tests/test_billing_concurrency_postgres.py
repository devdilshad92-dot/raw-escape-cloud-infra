"""Billing numbering & idempotency under real PostgreSQL row locks.

Run against a disposable *_test PostgreSQL database:
    TEST_POSTGRES_URL=postgresql+asyncpg://postgres:postgres@localhost:5432/raw_escape_test \\
        pytest tests/test_billing_concurrency_postgres.py
"""

import asyncio
import os
import uuid
from datetime import date, timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.clock import today_ist
from app.models import (
    AdminRole,
    AdminRoleSlug,
    AdminUser,
    Base,
    Batch,
    BillingDocument,
    Booking,
    SiteSettings,
    Trip,
)
from app.schemas.billing import InvoiceIssueRequest
from app.services.billing import create_or_get_booking_invoice, fy_start_year_for

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="Set TEST_POSTGRES_URL to a disposable *_test PostgreSQL database."
)


@pytest.mark.asyncio
async def test_parallel_invoices_gapless_and_idempotent_postgres() -> None:
    database = make_url(POSTGRES_URL).database or ""
    assert database.endswith("_test"), "Refusing to drop tables outside a *_test database."

    engine = create_async_engine(POSTGRES_URL)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)

    try:
        async with sessions() as setup:
            role = AdminRole(
                slug=AdminRoleSlug.SUPER_ADMIN.value, name="Super Admin", permissions=["*"]
            )
            setup.add(role)
            await setup.flush()
            admin = AdminUser(
                email="billing-pg@rawescape.in",
                full_name="Billing Admin",
                password_hash="x",
                role_id=role.id,
                is_active=True,
            )
            setup.add(admin)
            setup.add(SiteSettings(site_title="Raw Escape"))
            trip = Trip(
                slug="billing-concurrency",
                title="Billing Concurrency",
                location_summary="Test",
                duration_label="2D/1N",
                base_price_inr=2000,
                cover_image_url="https://example.com/c.jpg",
                cover_image_alt="Cover",
            )
            start = date.today() + timedelta(days=10)
            batch = Batch(
                trip=trip,
                batch_code="BILL-1",
                start_date=start,
                end_date=start + timedelta(days=1),
                price_inr=2000,
                total_seats=50,
                booked_seats=20,
                status="OPEN",
                is_published=True,
            )
            setup.add_all([trip, batch])
            await setup.flush()
            bookings: list[Booking] = []
            for i in range(20):
                b = Booking(
                    public_reference=f"RE-PG{i:05d}",
                    batch_id=batch.id,
                    status="CONFIRMED",
                    seat_count=1,
                    unit_price_inr=2000,
                    subtotal_inr=2000,
                    total_amount_inr=2000,
                    upfront_amount_inr=2000,
                    balance_due_inr=0,
                    lead_name=f"Guest {i}",
                    lead_email=f"g{i}@example.com",
                    lead_phone=f"+91980000{i:04d}",
                )
                bookings.append(b)
            setup.add_all(bookings)
            await setup.commit()
            booking_ids = [b.id for b in bookings]
            admin_id = admin.id

        async def issue_one(bid: uuid.UUID) -> tuple[str | None, bool]:
            async with sessions() as session:
                actor = await session.get(AdminUser, admin_id)
                assert actor is not None
                item, created = await create_or_get_booking_invoice(
                    session, bid, InvoiceIssueRequest(), admin=actor
                )
                return item.number, created

        # 20 parallel invoices -> 20 unique gapless numbers
        results = await asyncio.gather(*(issue_one(bid) for bid in booking_ids))
        fy = fy_start_year_for(today_ist())
        expected = {f"RE-INV-{fy}-{n:04d}" for n in range(1, 21)}
        got = {num for num, _ in results}
        assert got == expected
        assert all(created for _, created in results)

        # 10 parallel requests for one new booking -> 1 document
        async with sessions() as setup2:
            batch_id = await setup2.scalar(select(Batch.id))
            assert batch_id is not None
            b_same = Booking(
                public_reference="RE-PGSAME1",
                batch_id=batch_id,
                status="CONFIRMED",
                seat_count=1,
                unit_price_inr=2000,
                subtotal_inr=2000,
                total_amount_inr=2000,
                upfront_amount_inr=2000,
                balance_due_inr=0,
                lead_name="Same Guest",
                lead_email="same@example.com",
                lead_phone="+919800099999",
            )
            setup2.add(b_same)
            await setup2.commit()
            same_id = b_same.id

        same_results = await asyncio.gather(*(issue_one(same_id) for _ in range(10)))
        assert len({num for num, _ in same_results}) == 1
        assert sum(1 for _, created in same_results if created) == 1

        async with sessions() as check:
            total_docs = await check.scalar(select(func.count(BillingDocument.id)))
            assert total_docs == 21
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()
