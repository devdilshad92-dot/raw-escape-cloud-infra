"""Two staff using one travel credit, or moving into the last seats, at the same moment.

PostgreSQL only; see `test_addons_concurrency_postgres.py` for `TEST_POSTGRES_URL`.
"""

import asyncio
import os
import uuid
from datetime import timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.clock import today_ist
from app.core.exceptions import ConflictError
from app.models import (
    AdminRoleSlug,
    AdminUser,
    Base,
    Batch,
    Booking,
    BookingCancellation,
    Customer,
    TravelCredit,
    TravelCreditEntry,
    Traveler,
    Trip,
)
from app.schemas.travel_credit import BookingMoveConfirmRequest
from app.services.admin_auth import ensure_default_roles
from app.services.booking_moves import confirm_move
from app.services.travel_credits import redeem_credit

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="Set TEST_POSTGRES_URL to a disposable *_test PostgreSQL database."
)


def _booking(batch: Batch, customer: Customer, *, balance: int) -> Booking:
    return Booking(
        id=uuid.uuid4(),
        public_reference=f"RE-{uuid.uuid4().hex[:8].upper()}",
        batch_id=batch.id,
        customer_id=customer.id,
        status="CONFIRMED",
        seat_count=1,
        unit_price_inr=2000,
        subtotal_inr=2000,
        total_amount_inr=2000,
        upfront_amount_inr=2000 - balance,
        balance_due_inr=balance,
        lead_name="A",
        lead_email="a@example.com",
        lead_phone="+919845012345",
    )


@pytest.mark.asyncio
async def test_one_credit_and_one_seat_are_only_used_once() -> None:
    database = make_url(POSTGRES_URL).database or ""
    assert database.endswith("_test"), "Refusing to drop tables outside a *_test database."
    engine = create_async_engine(POSTGRES_URL)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    try:
        async with sessions() as db:
            roles = await ensure_default_roles(db)
            admin = AdminUser(
                email="ops@example.com",
                full_name="Ops",
                password_hash="unused",
                role_id=roles[AdminRoleSlug.SUPER_ADMIN.value].id,
            )
            trip = Trip(
                slug="race",
                title="Race",
                location_summary="Test",
                duration_label="2D/1N",
                base_price_inr=2000,
                cover_image_url="https://example.com/c.jpg",
                cover_image_alt="Cover",
            )
            customer = Customer(phone="+919845012345", full_name="A")
            db.add_all([admin, trip, customer])
            await db.flush()
            start = today_ist() + timedelta(days=10)
            batches = [
                Batch(
                    trip_id=trip.id,
                    batch_code=f"R{i}",
                    start_date=start,
                    end_date=start,
                    price_inr=2000,
                    total_seats=seats,
                    booked_seats=booked,
                )
                for i, (seats, booked) in enumerate(((5, 2), (1, 0)))
            ]
            db.add_all(batches)
            await db.flush()
            bookings = [_booking(batches[0], customer, balance=2000) for _ in range(2)]
            db.add_all(bookings)
            await db.flush()
            people = [Traveler(id=uuid.uuid4(), booking_id=b.id, full_name="A") for b in bookings]
            cancellation = BookingCancellation(
                id=uuid.uuid4(),
                booking_id=bookings[0].id,
                idempotency_key="seed-cancel",
                kind="CUSTOMER",
                reason="Seed",
                seats=1,
                days_before=5,
                cancelled_value_inr=2000,
                charge_inr=0,
                refundable_paise=200000,
                credited_paise=200000,
                gear_lines=[],
                before={},
                after={},
            )
            db.add_all([*people, cancellation])
            await db.flush()
            credit = TravelCredit(
                id=uuid.uuid4(),
                code="RC-RACE",
                customer_id=customer.id,
                source_booking_id=bookings[0].id,
                cancellation_id=cancellation.id,
                expires_on=start,
            )
            db.add(credit)
            await db.flush()
            db.add(
                TravelCreditEntry(
                    credit_id=credit.id,
                    booking_id=bookings[0].id,
                    kind="ISSUE",
                    amount_paise=200000,
                )
            )
            await db.commit()
            booking_ids = [b.id for b in bookings]
            traveler_ids = [p.id for p in people]
            target_id, admin_id, credit_id = batches[1].id, admin.id, credit.id

        async def _use(booking_id: uuid.UUID) -> bool:
            async with sessions() as db:
                staff = await db.get(AdminUser, admin_id)
                assert staff is not None
                try:
                    await redeem_credit(
                        db,
                        booking_id,
                        credit_id=credit_id,
                        amount_inr=1500,
                        idempotency_key=uuid.uuid4().hex,
                        admin=staff,
                    )
                except ConflictError:
                    return False
                return True

        assert sorted(await asyncio.gather(*map(_use, booking_ids))) == [False, True]

        async def _move(index: int) -> bool:
            async with sessions() as db:
                staff = await db.get(AdminUser, admin_id)
                assert staff is not None
                try:
                    await confirm_move(
                        db,
                        booking_ids[index],
                        BookingMoveConfirmRequest(
                            target_batch_id=target_id,
                            traveler_ids=[traveler_ids[index]],
                            reason="Race",
                            expected_new_fare_inr=2000,
                            expected_moved_paise=0,
                        ),
                        idempotency_key=uuid.uuid4().hex,
                        admin=staff,
                    )
                except ConflictError:
                    return False
                return True

        assert sorted(await asyncio.gather(_move(0), _move(1))) == [False, True]
        async with sessions() as db:
            target = await db.scalar(select(Batch).where(Batch.id == target_id))
            assert target is not None and (target.booked_seats, target.status) == (1, "FULL")
    finally:
        await engine.dispose()
