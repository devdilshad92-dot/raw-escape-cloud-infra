"""Concurrent offline collection vs capture webhook for one share on PostgreSQL."""

from __future__ import annotations

import asyncio
import os
import uuid
from datetime import UTC, datetime

import pytest
from sqlalchemy import func, select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.orm import selectinload

from app.core.exceptions import ConflictError
from app.models import (
    AdminRole,
    AdminRoleSlug,
    AdminUser,
    Base,
    Booking,
    BookingShare,
    Payment,
    PaymentAllocation,
    PaymentPurpose,
)
from app.schemas.split_payments import SplitAllocationIn, SplitCollectionRequest
from app.services.payment import _handle_payment_captured
from app.services.split_payments import record_split_collection, start_split
from tests.test_split_payments import _seed_group_booking

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")


@pytest.mark.skipif(not POSTGRES_URL, reason="Requires disposable TEST_POSTGRES_URL")
@pytest.mark.asyncio
async def test_concurrent_offline_collection_and_share_capture_webhook() -> None:
    assert (make_url(POSTGRES_URL).database or "").endswith("_test")
    engine = create_async_engine(POSTGRES_URL)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
            await conn.run_sync(Base.metadata.create_all)

        async with sessions() as db:
            role = AdminRole(slug=AdminRoleSlug.OPERATIONS_MANAGER.value, name="Ops")
            db.add(role)
            await db.flush()
            admin = AdminUser(
                email="ops-split-race@example.com",
                full_name="Ops Race",
                password_hash="hash",
                role_id=role.id,
                is_active=True,
            )
            db.add(admin)
            await db.commit()
            _trip, _batch, booking = await _seed_group_booking(
                db, seat_count=2, total_amount_inr=6000, balance_due_inr=4000
            )
            summary = await start_split(db, booking.id, admin=admin)
            share_id = summary.shares[0].id
            order_id = f"order_race_{uuid.uuid4().hex[:8]}"
            db.add(
                Payment(
                    booking_id=booking.id,
                    provider="razorpay",
                    provider_order_id=order_id,
                    amount_paise=2000 * 100,
                    currency="INR",
                    status="CREATED",
                    purpose=PaymentPurpose.BALANCE.value,
                    share_id=share_id,
                    payer_label="Anu",
                    created_at=datetime.now(UTC),
                )
            )
            await db.commit()
            booking_id, admin_id = booking.id, admin.id

        async def offline_collect() -> None:
            async with sessions() as db:
                admin_obj = await db.scalar(
                    select(AdminUser)
                    .options(selectinload(AdminUser.role))
                    .where(AdminUser.id == admin_id)
                )
                assert admin_obj is not None
                await record_split_collection(
                    db,
                    booking_id,
                    SplitCollectionRequest(
                        method="UPI",
                        payer_label="Anu",
                        allocations=[SplitAllocationIn(share_id=share_id, amount_inr=2000)],
                    ),
                    admin=admin_obj,
                    idempotency_key=f"race-idem-{uuid.uuid4().hex[:8]}",
                )

        async def capture_webhook() -> None:
            async with sessions() as db:
                await _handle_payment_captured(
                    db,
                    {
                        "event": "payment.captured",
                        "payload": {
                            "payment": {
                                "entity": {
                                    "id": f"pay_race_{uuid.uuid4().hex[:8]}",
                                    "order_id": order_id,
                                    "amount": 2000 * 100,
                                    "currency": "INR",
                                    "fee": 0,
                                    "tax": 0,
                                }
                            }
                        },
                    },
                )
                await db.commit()

        offline_result, webhook_result = await asyncio.gather(
            offline_collect(), capture_webhook(), return_exceptions=True
        )
        # The webhook must never fail. The staff collection may lose the race and be refused
        # (the share is already paid), but only with a ConflictError.
        assert not isinstance(webhook_result, BaseException), repr(webhook_result)
        if isinstance(offline_result, BaseException):
            assert isinstance(offline_result, ConflictError), repr(offline_result)

        async with sessions() as db:
            refreshed_share = await db.get(BookingShare, share_id)
            refreshed_booking = await db.get(Booking, booking_id)
            assert refreshed_share is not None and refreshed_booking is not None
            assert refreshed_share.paid_inr <= refreshed_share.amount_inr
            assert refreshed_share.paid_inr == 2000
            assert refreshed_booking.balance_due_inr == 2000
            alloc_sum = await db.scalar(
                select(func.coalesce(func.sum(PaymentAllocation.amount_inr), 0)).where(
                    PaymentAllocation.share_id == share_id
                )
            )
            assert alloc_sum == refreshed_share.paid_inr
    finally:
        await engine.dispose()
