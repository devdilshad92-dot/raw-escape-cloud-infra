"""Simultaneous vendor payments under real row locking (PostgreSQL only).

See `test_addons_concurrency_postgres.py` for how to point `TEST_POSTGRES_URL` at a
disposable database whose name ends in `_test`.
"""

import asyncio
import os
from decimal import Decimal

import pytest
from sqlalchemy import func, select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.clock import today_ist
from app.core.exceptions import ConflictError
from app.models import AdminRoleSlug, AdminUser, Base, Vendor, VendorBill, VendorPayment
from app.schemas.vendors import VendorPaymentCreateRequest
from app.services.admin_auth import ensure_default_roles
from app.services.vendors import record_vendor_payment

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="Set TEST_POSTGRES_URL to a disposable *_test PostgreSQL database."
)


@pytest.mark.asyncio
async def test_double_tap_replays_and_two_full_payments_cannot_both_land() -> None:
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
                email="finance@example.com",
                full_name="Finance",
                password_hash="unused",
                role_id=roles[AdminRoleSlug.FINANCE_MANAGER.value].id,
            )
            vendor = Vendor(name="Malabar Jeeps", category="TRANSPORT")
            setup.add_all([admin, vendor])
            await setup.flush()
            bills = [
                VendorBill(
                    vendor_id=vendor.id,
                    description=f"Bill {n}",
                    amount_paise=500_000,
                    bill_date=today_ist(),
                )
                for n in range(2)
            ]
            setup.add_all(bills)
            await setup.commit()
            admin_id, bill_ids = admin.id, [b.id for b in bills]

        async def pay(bill_id, key):
            async with sessions() as db:
                actor = await db.get(AdminUser, admin_id)
                return await record_vendor_payment(
                    db,
                    bill_id,
                    VendorPaymentCreateRequest(amount_inr=Decimal("5000"), method="UPI"),
                    idempotency_key=key,
                    admin=actor,
                )

        first, second = await asyncio.gather(pay(bill_ids[0], "same"), pay(bill_ids[0], "same"))
        assert first.id == second.id

        results = await asyncio.gather(
            pay(bill_ids[1], "one"), pay(bill_ids[1], "two"), return_exceptions=True
        )
        assert sum(isinstance(r, ConflictError) for r in results) == 1

        async with sessions() as check:
            rows = await check.execute(
                select(VendorPayment.bill_id, func.sum(VendorPayment.amount_paise)).group_by(
                    VendorPayment.bill_id
                )
            )
            totals = {bill_id: int(total) for bill_id, total in rows.all()}
        assert totals == dict.fromkeys(bill_ids, 500_000)
    finally:
        await engine.dispose()
