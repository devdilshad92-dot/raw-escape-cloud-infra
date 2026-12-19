"""PostgreSQL race tests: overlapping time off and double reimbursement."""

import asyncio
import os
from datetime import timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import selectinload

from app.core.clock import today_ist
from app.core.exceptions import ConflictError
from app.models import (
    AdminNotification,
    AdminRole,
    AdminRoleSlug,
    AdminUser,
    Base,
    FinanceEntry,
    StaffTimeOff,
)
from app.schemas.availability import StaffTimeOffCreateRequest
from app.schemas.reimbursements import ReimbursementPayRequest
from app.services.availability import create_time_off
from app.services.reimbursements import pay_reimbursements

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="Set TEST_POSTGRES_URL to a disposable *_test PostgreSQL database."
)


@pytest.mark.asyncio
async def test_parallel_time_off_and_reimbursement_succeed_once() -> None:
    database = make_url(POSTGRES_URL).database or ""
    assert database.endswith("_test"), "Refusing to drop tables outside a *_test database."
    engine = create_async_engine(POSTGRES_URL)
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
            await conn.run_sync(Base.metadata.create_all)
        sessions = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
        async with sessions() as db:
            role = AdminRole(
                name="Super Admin", slug=AdminRoleSlug.SUPER_ADMIN.value, permissions=["*"]
            )
            db.add(role)
            await db.flush()
            payer, staff = (
                AdminUser(
                    email=f"{name}@example.com",
                    full_name=name,
                    password_hash="x",
                    role_id=role.id,
                )
                for name in ("payer", "staff")
            )
            db.add_all([payer, staff])
            await db.flush()
            entry = FinanceEntry(
                kind="OVERHEAD",
                category="OTHER",
                amount_paise=50000,
                entry_date=today_ist(),
                approval_status="APPROVED",
                paid_by_admin_id=staff.id,
            )
            db.add(entry)
            await db.commit()
            payer_id, staff_id, entry_id = payer.id, staff.id, entry.id

        async def load(db: AsyncSession, admin_id) -> AdminUser:
            return (
                await db.execute(
                    select(AdminUser)
                    .options(selectinload(AdminUser.role))
                    .where(AdminUser.id == admin_id)
                )
            ).scalar_one()

        async def add_leave(offset: int) -> bool:
            async with sessions() as db:
                start = today_ist() + timedelta(days=offset)
                try:
                    await create_time_off(
                        db,
                        target_admin_id=staff_id,
                        payload=StaffTimeOffCreateRequest(
                            start_date=start, end_date=start + timedelta(days=6)
                        ),
                        actor=await load(db, staff_id),
                    )
                except ConflictError:
                    return False
                return True

        async def pay() -> bool:
            async with sessions() as db:
                try:
                    await pay_reimbursements(
                        db,
                        ReimbursementPayRequest(entry_ids=[entry_id], method="UPI"),
                        admin=await load(db, payer_id),
                    )
                except ConflictError:
                    return False
                return True

        assert sum(await asyncio.gather(*(add_leave(i) for i in range(5)))) == 1
        assert sum(await asyncio.gather(*(pay() for _ in range(5)))) == 1
        async with sessions() as db:
            assert await db.scalar(select(func.count()).select_from(StaffTimeOff)) == 1
            assert await db.scalar(select(func.count()).select_from(AdminNotification)) == 1
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()
