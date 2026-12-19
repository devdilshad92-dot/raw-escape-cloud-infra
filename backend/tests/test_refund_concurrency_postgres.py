"""Simultaneous refunds under real PostgreSQL row locks.

    TEST_POSTGRES_URL=postgresql+asyncpg://postgres:postgres@localhost:5432/raw_escape_test \\
        pytest tests/test_refund_concurrency_postgres.py
"""

import asyncio
import os
from datetime import UTC, datetime
from decimal import Decimal

import pytest
from sqlalchemy import select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.exceptions import ConflictError
from app.models import AdminRoleSlug, AdminUser, Base, Payment, PaymentPurpose, Refund
from app.schemas.payment import RefundCreateRequest
from app.schemas.productivity import OfflineRefundRequest
from app.services.booking_actions import record_offline_refund
from app.services.payment import initiate_admin_refund
from tests.test_booking_actions import _make_admin, _seed_booking, _seed_trip_and_batch

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="Set TEST_POSTGRES_URL to a disposable *_test PostgreSQL database."
)


class SlowGateway:
    def __init__(self) -> None:
        self.refund_keys: list[str] = []

    async def create_refund(self, **kwargs: object) -> dict[str, object]:
        self.refund_keys.append(str(kwargs["idempotency_key"]))
        await asyncio.sleep(0.05)
        # Razorpay answers a repeated key with the refund it already made.
        return {"id": f"rfnd_{kwargs['idempotency_key']}"}


@pytest.mark.asyncio
async def test_parallel_refunds_never_exceed_the_payment_postgres() -> None:
    database = make_url(POSTGRES_URL).database or ""
    assert database.endswith("_test"), "Refusing to drop tables outside a *_test database."
    engine = create_async_engine(POSTGRES_URL)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    gateway = SlowGateway()
    try:
        async with sessions() as db:
            _trip, batch = await _seed_trip_and_batch(db, total_seats=3)
            booking = await _seed_booking(db, batch, seat_count=3, total_inr=9000)
            admin, _ = await _make_admin(db, AdminRoleSlug.FINANCE_MANAGER)
            db.add(
                Payment(
                    booking_id=booking.id,
                    provider="razorpay",
                    provider_order_id="order_pg",
                    provider_payment_id="pay_pg",
                    amount_paise=900000,
                    status="CAPTURED",
                    purpose=PaymentPurpose.BOOKING.value,
                    captured_at=datetime.now(UTC),
                )
            )
            await db.commit()
            booking_id, admin_id = booking.id, admin.id

        async def online(key: str, paise: int) -> object:
            async with sessions() as db:
                user = await db.get(AdminUser, admin_id)
                assert user is not None
                return await initiate_admin_refund(
                    db,
                    booking_id=booking_id,
                    payload=RefundCreateRequest(amount_paise=paise, reason="Parallel"),
                    admin=user,
                    gateway=gateway,  # type: ignore[arg-type]
                    idempotency_key=key,
                )

        async def offline(key: str, rupees: int) -> object:
            async with sessions() as db:
                user = await db.get(AdminUser, admin_id)
                assert user is not None
                return await record_offline_refund(
                    db,
                    booking_id,
                    OfflineRefundRequest(
                        amount_inr=Decimal(rupees), method="UPI", reason="Parallel"
                    ),
                    idempotency_key=key,
                    admin=user,
                )

        # Five clicks of one refund, plus online and offline refunds racing for the rest.
        results = await asyncio.gather(
            *(online("same-click-01", 400000) for _ in range(5)),
            online("other-online-1", 400000),
            offline("other-offline", 4000),
            return_exceptions=True,
        )
        errors = [r for r in results if isinstance(r, BaseException)]
        assert all(isinstance(e, ConflictError) for e in errors), errors

        async with sessions() as db:
            rows = list((await db.execute(select(Refund))).scalars())
        assert sum(r.amount_paise for r in rows) == 800000
        assert len([r for r in rows if r.idempotency_key == "same-click-01"]) <= 1
        assert len(rows) == 2
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()
