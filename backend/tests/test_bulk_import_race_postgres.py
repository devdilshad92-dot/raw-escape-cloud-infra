"""Concurrent bulk booking import tests against a disposable PostgreSQL database."""

from __future__ import annotations

import asyncio
import os
import uuid

import pytest
from sqlalchemy import select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.orm import selectinload

from app.core.exceptions import ConflictError
from app.models import AdminRoleSlug, AdminUser, Base, Batch, Booking
from app.schemas.booking_import import BulkImportRow
from app.services.booking_import import commit_import, compute_content_hash
from tests.test_bulk_booking_import import _seed_no_pkg_trip_and_batch
from tests.test_rbac_team import _make_admin

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")


def _build_rows(count: int, *, phone_prefix: str) -> list[BulkImportRow]:
    return [
        BulkImportRow(
            row_number=idx + 2,
            lead_name=f"Student {idx}",
            phone=f"{phone_prefix}{idx:05d}",
            seats=1,
        )
        for idx in range(count)
    ]


@pytest.mark.skipif(not POSTGRES_URL, reason="Requires disposable TEST_POSTGRES_URL")
@pytest.mark.asyncio
async def test_concurrent_same_50_row_import_creates_once() -> None:
    assert (make_url(POSTGRES_URL).database or "").endswith("_test")
    engine = create_async_engine(POSTGRES_URL)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
            await conn.run_sync(Base.metadata.create_all)
        async with sessions() as db:
            _trip, batch = await _seed_no_pkg_trip_and_batch(
                db, total_seats=100, slug_suffix=uuid.uuid4().hex[:6]
            )
            admin, _headers = await _make_admin(db, AdminRoleSlug.OPERATIONS_MANAGER)
            admin_id = admin.id

        rows = _build_rows(50, phone_prefix="+9198450")
        content_hash = compute_content_hash(batch.id, rows)

        async def submit() -> bool:
            async with sessions() as db:
                actor = (
                    await db.execute(
                        select(AdminUser)
                        .options(selectinload(AdminUser.role))
                        .where(AdminUser.id == admin_id)
                    )
                ).scalar_one()
                result = await commit_import(
                    db,
                    batch_id=batch.id,
                    rows=rows,
                    content_hash=content_hash,
                    confirm_duplicates=False,
                    admin=actor,
                )
                return result.replayed

        replayed_flags = await asyncio.gather(submit(), submit())
        assert sorted(replayed_flags) == [False, True]
        async with sessions() as db:
            bookings = list((await db.scalars(select(Booking))).all())
            assert len(bookings) == 50
            reloaded = await db.get(Batch, batch.id)
            assert reloaded is not None
            assert reloaded.booked_seats == 50
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()


@pytest.mark.skipif(not POSTGRES_URL, reason="Requires disposable TEST_POSTGRES_URL")
@pytest.mark.asyncio
async def test_concurrent_different_120_row_imports_on_200_seat_batch() -> None:
    assert (make_url(POSTGRES_URL).database or "").endswith("_test")
    engine = create_async_engine(POSTGRES_URL)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
            await conn.run_sync(Base.metadata.create_all)
        async with sessions() as db:
            _trip, batch = await _seed_no_pkg_trip_and_batch(
                db, total_seats=200, slug_suffix=uuid.uuid4().hex[:6]
            )
            admin, _headers = await _make_admin(db, AdminRoleSlug.OPERATIONS_MANAGER)
            admin_id = admin.id

        rows_a = _build_rows(120, phone_prefix="+9198460")
        rows_b = _build_rows(120, phone_prefix="+9198470")
        hash_a = compute_content_hash(batch.id, rows_a)
        hash_b = compute_content_hash(batch.id, rows_b)

        async def submit(rows: list[BulkImportRow], content_hash: str) -> str:
            async with sessions() as db:
                actor = (
                    await db.execute(
                        select(AdminUser)
                        .options(selectinload(AdminUser.role))
                        .where(AdminUser.id == admin_id)
                    )
                ).scalar_one()
                try:
                    await commit_import(
                        db,
                        batch_id=batch.id,
                        rows=rows,
                        content_hash=content_hash,
                        confirm_duplicates=False,
                        admin=actor,
                    )
                    return "ok"
                except ConflictError:
                    return "conflict"

        outcomes = await asyncio.gather(submit(rows_a, hash_a), submit(rows_b, hash_b))
        assert sorted(outcomes) == ["conflict", "ok"]
        async with sessions() as db:
            bookings = list((await db.scalars(select(Booking))).all())
            assert len(bookings) == 120
            reloaded = await db.get(Batch, batch.id)
            assert reloaded is not None
            assert reloaded.booked_seats == 120
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()
