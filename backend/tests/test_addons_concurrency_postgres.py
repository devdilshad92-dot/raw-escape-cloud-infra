"""Post-booking gear add-ons under real row locking (PostgreSQL only).

SQLite ignores `SELECT ... FOR UPDATE`, so this test runs only when `TEST_POSTGRES_URL` points
at a disposable PostgreSQL database whose name ends in `_test`. It creates and drops every
table in that database. Example:

    docker exec raw-escape-postgres psql -U postgres -c "CREATE DATABASE raw_escape_test"
    TEST_POSTGRES_URL=postgresql+asyncpg://postgres:postgres@localhost:5432/raw_escape_test \\
        pytest tests/test_addons_concurrency_postgres.py
"""

import asyncio
import os
from datetime import date, timedelta
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.models import Base, Batch, Booking, Payment, PaymentPurpose, Trip
from app.schemas.payment import AddonVerifyRequest
from app.services.addons import handle_addon_webhook_capture, verify_addon_payment
from tests.test_payments import _sign_checkout

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="Set TEST_POSTGRES_URL to a disposable *_test PostgreSQL database."
)

EMAIL = "meera@example.com"
KEY_SECRET = "rzp_concurrency_secret"


def _line(item_id: str, quantity: int, unit: int) -> dict[str, Any]:
    return {
        "item_id": item_id,
        "name": item_id.title(),
        "mode": "RENT",
        "quantity": quantity,
        "unit_price_inr": unit,
        "line_total_inr": unit * quantity,
    }


class CapturedGateway:
    async def fetch_payment(self, payment_id: str) -> dict[str, Any]:
        return {"id": payment_id, "order_id": "order_1", "amount": 30000, "status": "captured"}


@pytest.mark.asyncio
async def test_concurrent_verify_and_webhooks_add_each_order_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    database = make_url(POSTGRES_URL).database or ""
    assert database.endswith("_test"), "Refusing to drop tables outside a *_test database."
    monkeypatch.setenv("RAZORPAY_KEY_SECRET", KEY_SECRET)
    get_settings.cache_clear()

    engine = create_async_engine(POSTGRES_URL)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)

    try:
        async with sessions() as setup:
            trip = Trip(
                slug="gear-concurrency",
                title="Gear Concurrency",
                location_summary="Test",
                duration_label="2D/1N",
                base_price_inr=2000,
                cover_image_url="https://example.com/c.jpg",
                cover_image_alt="Cover",
            )
            start = date.today() + timedelta(days=10)
            batch = Batch(
                trip=trip,
                batch_code="GEAR-1",
                start_date=start,
                end_date=start + timedelta(days=1),
                price_inr=2000,
                total_seats=10,
                booked_seats=1,
                status="OPEN",
                is_published=True,
            )
            booking = Booking(
                public_reference="RE-CONC0001",
                batch=batch,
                status="CONFIRMED",
                seat_count=1,
                unit_price_inr=2000,
                total_amount_inr=2000,
                lead_name="Meera",
                lead_email=EMAIL,
                lead_phone="+919800000000",
            )
            orders = [
                Payment(
                    booking=booking,
                    provider_order_id="order_1",
                    amount_paise=30000,
                    status="CREATED",
                    purpose=PaymentPurpose.ADDONS.value,
                    addon_lines=[_line("poles", 2, 150)],
                ),
                Payment(
                    booking=booking,
                    provider_order_id="order_2",
                    amount_paise=45000,
                    status="CREATED",
                    purpose=PaymentPurpose.ADDONS.value,
                    addon_lines=[_line("poles", 1, 150), _line("shoes", 1, 300)],
                ),
            ]
            setup.add_all([trip, batch, booking, *orders])
            await setup.commit()

        async def webhook(order_id: str, amount: int) -> None:
            async with sessions() as session:
                entity = {"id": f"pay_{order_id}", "amount": amount, "currency": "INR"}
                await handle_addon_webhook_capture(session, order_id=order_id, entity=entity)
                await session.commit()

        async def verify() -> None:
            async with sessions() as session:
                await verify_addon_payment(
                    session,
                    booking_reference="RE-CONC0001",
                    payload=AddonVerifyRequest(
                        razorpay_order_id="order_1",
                        razorpay_payment_id="pay_order_1",
                        razorpay_signature=_sign_checkout("order_1", "pay_order_1", KEY_SECRET),
                    ),
                    gateway=CapturedGateway(),  # type: ignore[arg-type]
                    email=EMAIL,
                )

        # Order 1 arrives three times at once (two webhooks and the checkout verify) while
        # order 2's webhook lands concurrently.
        await asyncio.gather(
            webhook("order_1", 30000),
            verify(),
            webhook("order_1", 30000),
            webhook("order_2", 45000),
        )

        async with sessions() as check:
            booking = await check.scalar(
                select(Booking).where(Booking.public_reference == "RE-CONC0001")
            )
            assert booking is not None
            assert booking.addons_total_inr == 750
            assert booking.total_amount_inr == 2750
            assert booking.upfront_amount_inr == 2750
            quantities = {line["item_id"]: line["quantity"] for line in booking.gear_addons}
            assert quantities == {"poles": 3, "shoes": 1}
            statuses = (await check.scalars(select(Payment.status))).all()
            assert statuses == ["CAPTURED", "CAPTURED"]
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()
        get_settings.cache_clear()
