"""Simultaneous parent changes in the location library under real PostgreSQL row locks.

    TEST_POSTGRES_URL=postgresql+asyncpg://postgres:postgres@localhost:5432/raw_escape_test \\
        pytest tests/test_location_race_postgres.py
"""

import asyncio
import os
import uuid

import pytest
from sqlalchemy import select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import joinedload

from app.core.exceptions import ConflictError
from app.models import AdminRoleSlug, AdminUser, Base, Location
from app.schemas.location import LocationWriteRequest
from app.services.locations import create_location, update_location
from tests.test_booking_actions import _make_admin

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="Set TEST_POSTGRES_URL to a disposable *_test PostgreSQL database."
)


def _place(name: str, parent_id: uuid.UUID | None = None) -> LocationWriteRequest:
    return LocationWriteRequest(name=name, types=["PEAK"], parent_id=parent_id)


@pytest.mark.asyncio
async def test_opposite_parent_changes_never_loop_or_deadlock_postgres() -> None:
    database = make_url(POSTGRES_URL).database or ""
    assert database.endswith("_test"), "Refusing to drop tables outside a *_test database."
    engine = create_async_engine(POSTGRES_URL)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    try:
        async with sessions() as db:
            admin, _ = await _make_admin(db, AdminRoleSlug.OPERATIONS_MANAGER)
            await db.commit()
            admin_id = admin.id

        async def make(name: str) -> uuid.UUID:
            async with sessions() as db:
                user = await db.get(AdminUser, admin_id, options=[joinedload(AdminUser.role)])
                assert user is not None
                return (await create_location(db, _place(name), admin=user)).id

        async def move(place_id: uuid.UUID, name: str, parent_id: uuid.UUID) -> object:
            async with sessions() as db:
                user = await db.get(AdminUser, admin_id, options=[joinedload(AdminUser.role)])
                assert user is not None
                return await update_location(db, place_id, _place(name, parent_id), admin=user)

        for i in range(8):
            first, second = await make(f"First {i}"), await make(f"Second {i}")
            results = await asyncio.gather(
                move(first, f"First {i}", second),
                move(second, f"Second {i}", first),
                return_exceptions=True,
            )
            errors = [r for r in results if isinstance(r, BaseException)]
            assert len(errors) == 1 and isinstance(errors[0], ConflictError), errors
            async with sessions() as db:
                parents = (
                    await db.execute(
                        select(Location.parent_id).where(Location.id.in_([first, second]))
                    )
                ).scalars()
                assert sum(p is not None for p in parents) == 1
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()
