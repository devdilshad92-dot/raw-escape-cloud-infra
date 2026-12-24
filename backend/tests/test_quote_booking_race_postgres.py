"""Concurrent conversion of one accepted quotation against a disposable PostgreSQL DB."""

import asyncio
import os
from datetime import timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.clock import today_ist
from app.core.exceptions import ConflictError
from app.models import AdminRole, AdminRoleSlug, AdminUser, Base, Batch, Booking, Quotation
from app.models.quotation import QuotationStatus
from app.schemas.admin_cms import AdminOfflineBookingCreateRequest
from app.services.admin_cms import create_admin_offline_booking
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")


@pytest.mark.skipif(not POSTGRES_URL, reason="Requires disposable TEST_POSTGRES_URL")
@pytest.mark.asyncio
async def test_concurrent_quote_conversions_create_single_booking() -> None:
    assert (make_url(POSTGRES_URL).database or "").endswith("_test")
    engine = create_async_engine(POSTGRES_URL)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
            await conn.run_sync(Base.metadata.create_all)

        async with sessions() as db:
            trip, batch = await _seed_trip_and_batch(db, total_seats=450, price_inr=3000)
            role = AdminRole(slug=AdminRoleSlug.OPERATIONS_MANAGER.value, name="Ops")
            db.add(role)
            await db.flush()
            admin = AdminUser(
                email="ops-race@example.com",
                full_name="Ops Race",
                password_hash="hash",
                role_id=role.id,
                is_active=True,
            )
            db.add(admin)
            await db.flush()
            quote = Quotation(
                reference="QT-RACE0001",
                customer_name="College Group",
                customer_phone="+919845000001",
                trip_id=trip.id,
                batch_id=batch.id,
                seat_count=220,
                complimentary_seats=0,
                items=[{"label": "Trek package", "quantity": 220, "unitAmountInr": 3000}],
                discount_inr=0,
                total_inr=660000,
                valid_until=today_ist() + timedelta(days=7),
                status=QuotationStatus.ACCEPTED.value,
                revision=1,
                created_by_admin_id=admin.id,
            )
            db.add(quote)
            await db.commit()
            batch_id, quote_id, admin_id = batch.id, quote.id, admin.id

        async def convert(index: int) -> str:
            async with sessions() as db:
                admin_obj = await db.get(AdminUser, admin_id)
                assert admin_obj is not None
                try:
                    await create_admin_offline_booking(
                        db,
                        AdminOfflineBookingCreateRequest(
                            batch_id=batch_id,
                            seat_count=220,
                            lead_name="College Group",
                            lead_phone="+919845000001",
                            amount_paid_inr=100000,
                            quotation_id=quote_id,
                        ),
                        admin=admin_obj,
                        idempotency_key=f"quote-race-{index}",
                    )
                    return "created"
                except ConflictError:
                    return "conflict"

        outcomes = await asyncio.gather(*(convert(i) for i in range(5)))
        assert outcomes.count("created") == 1
        assert outcomes.count("conflict") == 4

        async with sessions() as db:
            bookings = list((await db.scalars(select(Booking))).all())
            assert len(bookings) == 1
            assert bookings[0].quotation_id == quote_id
            refreshed_batch = await db.get(Batch, batch_id)
            assert refreshed_batch is not None
            assert refreshed_batch.booked_seats == 220
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()
