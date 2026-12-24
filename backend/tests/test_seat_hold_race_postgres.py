"""PostgreSQL concurrency test: seat hold vs concurrent public reservations."""

import asyncio
import os
import uuid
from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import selectinload

from app.core.config import get_settings
from app.core.exceptions import ConflictError
from app.core.security import hash_password
from app.models import AdminRoleSlug, AdminUser, Base, Batch, SiteSettings, Trip
from app.schemas.booking import BookingCreateRequest
from app.schemas.seat_holds import SeatHoldCreateRequest
from app.services.admin_auth import ensure_default_roles
from app.services.booking import create_seat_reservation
from app.services.seat_holds import create_hold

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")
pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="Set TEST_POSTGRES_URL to a disposable *_test PostgreSQL database."
)


@pytest.mark.asyncio
async def test_concurrent_seat_hold_and_public_reservations_respect_capacity(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("BOOKING_RATE_LIMIT_MAX_ATTEMPTS", "100000")
    get_settings.cache_clear()
    assert (make_url(POSTGRES_URL).database or "").endswith("_test")
    engine = create_async_engine(POSTGRES_URL, pool_size=15, max_overflow=5)
    sessions = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    try:
        async with sessions() as db:
            db.add(SiteSettings(site_title="Raw Escape", tagline="Treks"))
            roles = await ensure_default_roles(db)
            ops = AdminUser(
                email="ops-hold-race@example.test",
                full_name="Ops Hold Race",
                password_hash=hash_password("AdminPass123!"),
                role_id=roles[AdminRoleSlug.OPERATIONS_MANAGER.value].id,
            )
            trip = Trip(
                slug="hold-race-trip",
                title="Hold Race Trip",
                location_summary="Western Ghats",
                duration_label="2D/1N",
                difficulty="Moderate",
                base_price_inr=3000,
                cover_image_url="https://example.com/cover.jpg",
                cover_image_alt="Cover",
                is_published=True,
            )
            batch = Batch(
                trip=trip,
                batch_code="HR-01",
                start_date=date.today() + timedelta(days=10),
                end_date=date.today() + timedelta(days=11),
                price_inr=3000,
                total_seats=10,
                booked_seats=0,
                reserved_seats=0,
                blocked_seats=0,
                status="OPEN",
                is_published=True,
            )
            db.add_all([ops, trip, batch])
            await db.commit()
            batch_id = batch.id
            ops_id = ops.id

        expires_at = datetime.now(UTC) + timedelta(days=2)

        async def _do_hold() -> bool:
            async with sessions() as s:
                admin = await s.scalar(
                    select(AdminUser)
                    .options(selectinload(AdminUser.role))
                    .where(AdminUser.id == ops_id)
                )
                assert admin is not None
                try:
                    await create_hold(
                        s,
                        SeatHoldCreateRequest(
                            batch_id=batch_id,
                            label="Race College",
                            seats=6,
                            expires_at=expires_at,
                        ),
                        admin=admin,
                    )
                    return True
                except ConflictError:
                    return False

        async def _do_public(i: int) -> bool:
            async with sessions() as s:
                try:
                    await create_seat_reservation(
                        s,
                        BookingCreateRequest(
                            batch_id=batch_id,
                            seat_count=1,
                            lead_name=f"Guest {i}",
                            lead_email=f"guest-{i}@example.test",
                            lead_phone=f"+9198000000{i:02d}",
                            whatsapp_opt_in=False,
                        ),
                        idempotency_key=f"race-{i}-{uuid.uuid4().hex[:8]}",
                        client_ip="127.0.0.1",
                    )
                    return True
                except ConflictError:
                    return False

        results = await asyncio.gather(
            _do_hold(), *[_do_public(i) for i in range(6)], return_exceptions=False
        )
        hold_won = results[0]
        public_wins = sum(1 for r in results[1:] if r)

        async with sessions() as db:
            final_batch = await db.get(Batch, batch_id)
            assert final_batch is not None
            total_allocated = (
                final_batch.booked_seats + final_batch.reserved_seats + final_batch.blocked_seats
            )
            assert total_allocated <= 10
            if hold_won:
                assert final_batch.blocked_seats == 6
                assert public_wins <= 4
            else:
                assert public_wins == 6
    finally:
        get_settings.cache_clear()
        await engine.dispose()
