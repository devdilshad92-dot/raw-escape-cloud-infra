"""Acceptance gate 3: 220 separate one-seat bookings on one departure (PostgreSQL only).

Mixes online test-gateway payments and staff desk bookings, then checks holds, blocked
seats, expiry, failed payments, the last-seat race, same-key retries and the 221st attempt.
Point TEST_POSTGRES_URL at a disposable database whose name ends in `_test`.
"""

import asyncio
import hashlib
import hmac
import json
import os
import uuid
from collections.abc import Generator
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from sqlalchemy import func, select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import selectinload

from app.core.config import get_settings
from app.core.exceptions import ConflictError
from app.core.security import hash_password
from app.models import (
    AdminRoleSlug,
    AdminUser,
    Base,
    Batch,
    Booking,
    BookingStatus,
    Payment,
    SiteSettings,
    Trip,
)
from app.schemas.admin_cms import AdminOfflineBookingCreateRequest
from app.schemas.booking import BookingCreateRequest
from app.services.admin_auth import ensure_default_roles
from app.services.admin_cms import create_admin_offline_booking
from app.services.booking import create_seat_reservation, release_expired_reservations
from app.services.payment import create_payment_order, process_razorpay_webhook

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")
pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="Set TEST_POSTGRES_URL to a disposable *_test PostgreSQL database."
)
SEATS = 220
PRICE = 3000


class _Gateway:
    def __init__(self) -> None:
        self.counter = 0

    async def create_order(
        self, *, amount_paise: int, currency: str, receipt: str, notes: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        self.counter += 1
        return {
            "id": f"order_t220_{self.counter}_{uuid.uuid4().hex[:6]}",
            "amount": amount_paise,
            "currency": currency,
        }

    async def fetch_payment(self, payment_id: str) -> dict[str, Any]:  # pragma: no cover
        raise AssertionError("not used")


@pytest.fixture(autouse=True)
def _secrets(monkeypatch: pytest.MonkeyPatch) -> Generator[None, None, None]:
    monkeypatch.setenv("RAZORPAY_KEY_SECRET", "rzp_test_secret_220")
    monkeypatch.setenv("RAZORPAY_WEBHOOK_SECRET", "rzp_webhook_secret_220")
    monkeypatch.setenv("BOOKING_RATE_LIMIT_MAX_ATTEMPTS", "100000")
    monkeypatch.setenv("PAYMENT_RATE_LIMIT_MAX_ATTEMPTS", "100000")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def _webhook(event: str, order_id: str, amount: int) -> tuple[bytes, str]:
    raw = json.dumps(
        {
            "event": event,
            "payload": {
                "payment": {
                    "entity": {
                        "id": f"pay_{uuid.uuid4().hex[:10]}",
                        "order_id": order_id,
                        "amount": amount,
                        "currency": "INR",
                        "error_description": "Card declined (test)",
                    }
                }
            },
        }
    ).encode()
    secret = get_settings().razorpay_webhook_secret.encode()
    return raw, hmac.new(secret, raw, hashlib.sha256).hexdigest()


@pytest.mark.asyncio
async def test_220_separate_bookings_fill_one_departure_exactly() -> None:
    assert (make_url(POSTGRES_URL).database or "").endswith("_test")
    engine = create_async_engine(POSTGRES_URL, pool_size=20, max_overflow=10)
    sessions = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    gw = _Gateway()
    try:
        async with sessions() as db:
            db.add(SiteSettings(site_title="Raw Escape", tagline="Treks"))
            roles = await ensure_default_roles(db)
            ops = AdminUser(
                email="ops-220@example.test",
                full_name="Ops Tester",
                password_hash=hash_password("AdminPass123!"),
                role_id=roles[AdminRoleSlug.OPERATIONS_MANAGER.value].id,
            )
            trip = Trip(
                slug="t220-trek",
                title="T220 Trek",
                location_summary="Test",
                duration_label="2D/1N",
                base_price_inr=PRICE,
                cover_image_url="https://example.com/c.jpg",
                cover_image_alt="Cover",
                is_published=True,
            )
            start = date.today() + timedelta(days=20)
            batch = Batch(
                trip=trip,
                batch_code="T220-1",
                start_date=start,
                end_date=start + timedelta(days=1),
                price_inr=PRICE,
                total_seats=SEATS,
                status="OPEN",
                is_published=True,
            )
            db.add_all([ops, trip, batch])
            await db.commit()
            batch_id, ops_id = batch.id, ops.id

        async def admin(db: AsyncSession) -> AdminUser:
            return (
                await db.scalars(
                    select(AdminUser)
                    .options(selectinload(AdminUser.role))
                    .where(AdminUser.id == ops_id)
                )
            ).one()

        async def offline(i: int, *, allow_overbook: bool = False) -> str:
            async with sessions() as db:
                created = await create_admin_offline_booking(
                    db,
                    AdminOfflineBookingCreateRequest(
                        batch_id=batch_id,
                        seat_count=1,
                        lead_name=f"Desk Traveller {i}",
                        lead_phone=f"+9198{i:08d}",
                        allow_overbook=allow_overbook,
                    ),
                    admin=await admin(db),
                )
                return created.public_reference

        async def hold(i: int, key: str | None = None) -> tuple[str, str, bool]:
            async with sessions() as db:
                res, created = await create_seat_reservation(
                    db,
                    BookingCreateRequest(
                        batch_id=batch_id,
                        seat_count=1,
                        lead_name=f"Online Traveller {i}",
                        lead_email=f"online{i}@example.test",
                        lead_phone=f"+9197{i:08d}",
                    ),
                    idempotency_key=key or f"t220-{i}-{uuid.uuid4().hex[:6]}",
                    client_ip=f"10.{i // 250}.{i % 250}.7",
                )
                return res.public_reference, res.lookup_token or "", created

        async def pay(ref: str, token: str, event: str = "payment.captured") -> None:
            async with sessions() as db:
                order = await create_payment_order(
                    db, booking_reference=ref, gateway=gw, lookup_token=token
                )
                order_id, amount = order.order_id, order.amount_paise
            raw, sig = _webhook(event, order_id, amount)
            async with sessions() as db:
                await process_razorpay_webhook(
                    db, raw_body=raw, signature=sig, event_id_header=f"evt_{uuid.uuid4().hex}"
                )

        async def online(i: int) -> str:
            ref, token, _ = await hold(i)
            await pay(ref, token)
            return ref

        async def counts() -> tuple[int, int, int, int]:
            async with sessions() as db:
                b = await db.get(Batch, batch_id, populate_existing=True)
                confirmed = await db.scalar(
                    select(func.coalesce(func.sum(Booking.seat_count), 0)).where(
                        Booking.batch_id == batch_id,
                        Booking.status == BookingStatus.CONFIRMED.value,
                    )
                )
                assert b is not None
                return b.booked_seats, b.reserved_seats, b.blocked_seats, int(confirmed or 0)

        refs: list[str] = []
        # 1) 100 desk bookings, 10 at a time, competing for the batch row lock.
        for start_i in range(0, 100, 10):
            refs += await asyncio.gather(*(offline(i) for i in range(start_i, start_i + 10)))
        assert await counts() == (100, 0, 0, 100)

        # 2) 110 online bookings paid through the test gateway webhook, 10 at a time.
        for start_i in range(100, 210, 10):
            refs += await asyncio.gather(*(online(i) for i in range(start_i, start_i + 10)))
        assert await counts() == (210, 0, 0, 210)

        # 3) Blocked seats: hold 8 of the last 10 back; a 3-seat desk group no longer fits.
        async with sessions() as db:
            b = await db.get(Batch, batch_id)
            assert b is not None
            b.blocked_seats = 8
            await db.commit()
        with pytest.raises(ConflictError):
            async with sessions() as db:
                await create_admin_offline_booking(
                    db,
                    AdminOfflineBookingCreateRequest(
                        batch_id=batch_id,
                        seat_count=3,
                        lead_name="Blocked Group",
                        lead_phone="+919600000001",
                    ),
                    admin=await admin(db),
                )
        async with sessions() as db:
            b = await db.get(Batch, batch_id)
            assert b is not None
            b.blocked_seats = 0
            await db.commit()

        # 4) Holds that expire and a payment that fails both give seats back.
        expiring = [await hold(300 + i) for i in range(3)]
        failing_ref, failing_token, _ = await hold(310)
        assert (await counts())[1] == 4
        await pay(failing_ref, failing_token, event="payment.failed")
        assert (await counts())[1] == 3
        async with sessions() as db:
            for ref, _, _ in expiring:
                bk = await db.scalar(select(Booking).where(Booking.public_reference == ref))
                assert bk is not None
                bk.reserved_until = datetime.now(UTC) - timedelta(minutes=1)
            await db.commit()
        async with sessions() as db:
            assert await release_expired_reservations(db) == 3
        async with sessions() as db:  # Running expiry again is a safe no-op.
            assert await release_expired_reservations(db) == 0
        assert await counts() == (210, 0, 0, 210)

        # 5) Nine more online bookings leave exactly one seat.
        refs += await asyncio.gather(*(online(i) for i in range(210, 219)))
        assert await counts() == (219, 0, 0, 219)

        # 6) Same request retried concurrently with one key holds the seat once.
        key = "t220-last-seat-retry"
        retries = await asyncio.gather(*(hold(219, key) for _ in range(5)), return_exceptions=True)
        ok = [r for r in retries if isinstance(r, tuple)]
        assert ok and len({r[0] for r in ok}) == 1 and sum(1 for r in ok if r[2]) == 1
        # 7) Ten other buyers race for that same (now held) last seat: all lose.
        racers = await asyncio.gather(*(hold(400 + i) for i in range(10)), return_exceptions=True)
        assert all(isinstance(r, ConflictError) for r in racers), racers
        await pay(ok[0][0], ok[0][1])
        refs.append(ok[0][0])
        assert await counts() == (220, 0, 0, 220)

        # 8) The 221st attempt fails online and at the desk without an override.
        with pytest.raises(ConflictError):
            await hold(500)
        with pytest.raises(ConflictError):
            await offline(500)

        # 9) Exact database counts: 220 distinct references, one seat each, no duplicates.
        assert len(refs) == SEATS and len(set(refs)) == SEATS
        async with sessions() as db:
            rows = (
                await db.execute(
                    select(Booking.public_reference, Booking.seat_count).where(
                        Booking.batch_id == batch_id,
                        Booking.status == BookingStatus.CONFIRMED.value,
                    )
                )
            ).all()
            assert len(rows) == SEATS and {r[0] for r in rows} == set(refs)
            assert all(r[1] == 1 for r in rows)
            captured = await db.scalar(
                select(func.count()).select_from(Payment).where(Payment.status == "CAPTURED")
            )
            assert captured == 120
            failed = await db.scalar(
                select(func.count())
                .select_from(Booking)
                .where(
                    Booking.batch_id == batch_id,
                    Booking.status == BookingStatus.PAYMENT_FAILED.value,
                )
            )
            expired = await db.scalar(
                select(func.count())
                .select_from(Booking)
                .where(Booking.batch_id == batch_id, Booking.status == BookingStatus.EXPIRED.value)
            )
            assert (failed, expired) == (1, 3)

        # 10) Capacity cannot be cut below what is sold; an authorized override may add a seat.
        extra = await offline(501, allow_overbook=True)
        assert extra not in refs
        booked, reserved, _, confirmed = await counts()
        assert (booked, reserved, confirmed) == (221, 0, 221)
        async with sessions() as db:
            b = await db.get(Batch, batch_id)
            assert b is not None and b.total_seats >= booked
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()
