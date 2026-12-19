"""Two automation workers at once, and analytics date grouping, on PostgreSQL only.

See `test_addons_concurrency_postgres.py` for how to point `TEST_POSTGRES_URL` at a
disposable database whose name ends in `_test`.
"""

import asyncio
import os
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta

import pytest
import pytest_asyncio
from sqlalchemy import func, select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import selectinload

from app.models import (
    AdminRoleSlug,
    AdminUser,
    AutomationRule,
    AutomationRun,
    Base,
    EnquiryLead,
    LeadScore,
    LeadSourceChannel,
    LeadStatus,
    StaffTask,
)
from app.services.admin_auth import ensure_default_roles
from app.services.analytics import get_analytics
from app.services.automations import run_automations_pass

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="Set TEST_POSTGRES_URL to a disposable *_test PostgreSQL database."
)

LEADS = 30
Sessions = async_sessionmaker[AsyncSession]


@pytest_asyncio.fixture
async def sessions() -> AsyncIterator[Sessions]:
    database = make_url(POSTGRES_URL).database or ""
    assert database.endswith("_test"), "Refusing to drop tables outside a *_test database."
    engine = create_async_engine(POSTGRES_URL)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    try:
        yield async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()


async def _seed(sessions: Sessions) -> None:
    old = datetime.now(UTC) - timedelta(hours=48)
    async with sessions() as db:
        for i in range(LEADS):
            db.add(
                EnquiryLead(
                    full_name=f"Lead {i}",
                    phone=f"+91983333{i:04d}",
                    source_channel=LeadSourceChannel.WHATSAPP.value,
                    lead_score=LeadScore.WARM.value,
                    status=LeadStatus.NEW.value,
                    created_at=old,
                    updated_at=old,
                )
            )
        db.add(
            AutomationRule(
                name="Stale",
                trigger="LEAD_STALE",
                conditions={"hours": 24},
                action="CREATE_TASK",
                action_config={"title": "Call"},
                is_active=True,
                activated_at=old,
            )
        )
        await db.commit()


@pytest.mark.asyncio
async def test_two_workers_act_once_per_subject_and_once_per_retry(sessions: Sessions) -> None:
    await _seed(sessions)
    now = datetime.now(UTC)
    calls = 0

    async def failing(*_args: object) -> str:
        nonlocal calls
        calls += 1
        await asyncio.sleep(0.005)
        raise RuntimeError("boom")

    async def one_pass(when: datetime, executor: object | None = None) -> dict[str, int]:
        async with sessions() as db:
            return await run_automations_pass(db, now=when, action_executor=executor)

    await asyncio.gather(one_pass(now, failing), one_pass(now, failing))
    assert calls == LEADS

    # Retries succeed this time; overlapping workers must not create a second task.
    retry_at = now + timedelta(minutes=6)
    results = await asyncio.gather(one_pass(retry_at), one_pass(retry_at))
    assert sum(r["done"] for r in results) == LEADS
    async with sessions() as db:
        assert await db.scalar(select(func.count(StaffTask.id))) == LEADS
        assert await db.scalar(select(func.count(AutomationRun.id))) == LEADS
        assert await db.scalar(select(func.max(AutomationRun.attempts))) == 2


@pytest.mark.asyncio
async def test_analytics_queries_run_on_postgresql(sessions: Sessions) -> None:
    await _seed(sessions)
    async with sessions() as db:
        roles = await ensure_default_roles(db)
        db.add(
            AdminUser(
                email="finance@example.com",
                full_name="Finance",
                password_hash="unused",
                role_id=roles[AdminRoleSlug.FINANCE_MANAGER.value].id,
            )
        )
        await db.commit()
        db.expunge_all()
        admin = (
            await db.execute(select(AdminUser).options(selectinload(AdminUser.role)))
        ).scalar_one()
        today = datetime.now(UTC).date()
        for days in (30, 200):
            report = await get_analytics(
                db, admin=admin, from_date=today - timedelta(days=days), to_date=today
            )
            assert report.granularity == ("day" if days == 30 else "month")
            assert report.summary.leads_total == LEADS
            assert report.money_visible is True
