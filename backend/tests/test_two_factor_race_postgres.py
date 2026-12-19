"""PostgreSQL race test: one verification code can never sign in twice."""

import asyncio
import os
import time

import pytest
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.models import AdminRole, AdminRoleSlug, AdminTwoFactor, AdminUser, Base
from app.services.two_factor import (
    TOTP_PERIOD_SECONDS,
    compute_totp_at_step,
    consume_recovery_code,
    consume_totp_code,
    derive_totp_secret,
    get_two_factor_record,
    replace_recovery_codes,
)

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="Set TEST_POSTGRES_URL to a disposable *_test PostgreSQL database."
)


@pytest.mark.asyncio
async def test_parallel_use_of_one_code_succeeds_once() -> None:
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
            admin = AdminUser(
                email="race@example.com", full_name="Race", password_hash="x", role_id=role.id
            )
            db.add(admin)
            await db.flush()
            nonce = os.urandom(32)
            db.add(AdminTwoFactor(admin_user_id=admin.id, nonce=nonce))
            recovery = (await replace_recovery_codes(db, admin.id))[0]
            await db.commit()
            admin_id = admin.id

        now = time.time()
        code = compute_totp_at_step(
            derive_totp_secret(admin_id, nonce), int(now // TOTP_PERIOD_SECONDS)
        )

        async def use_totp() -> bool:
            async with sessions() as db:
                record = await get_two_factor_record(db, admin_id)
                assert record is not None
                used = await consume_totp_code(db, record, code, now_timestamp=now)
                await db.commit()
                return used

        async def use_recovery() -> bool:
            async with sessions() as db:
                used = await consume_recovery_code(db, admin_id, recovery)
                await db.commit()
                return used

        assert sum(await asyncio.gather(*(use_totp() for _ in range(5)))) == 1
        assert sum(await asyncio.gather(*(use_recovery() for _ in range(5)))) == 1
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()
