"""Local payment simulator: test-only checkout that still uses the real signature checks."""

from collections.abc import Generator

import pytest
from httpx import AsyncClient
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.integrations.razorpay import client as razorpay_client
from app.main import app, include_dev_routes
from app.models import Booking, BookingStatus, Payment
from tests.test_payments import _setup_batch_and_reservation

SIM_PATH = "/api/dev/payment-simulator/{order_id}"


@pytest.fixture
def simulator(monkeypatch: pytest.MonkeyPatch) -> Generator[None, None, None]:
    monkeypatch.setenv("RAZORPAY_KEY_ID", "rzp_test_key_sim")
    monkeypatch.setenv("RAZORPAY_KEY_SECRET", "rzp_test_secret_sim")
    monkeypatch.setenv("RAZORPAY_WEBHOOK_SECRET", "rzp_webhook_secret_sim")
    monkeypatch.setenv("PAYMENT_SIMULATOR_ENABLED", "true")
    get_settings.cache_clear()
    monkeypatch.setattr(razorpay_client, "_simulator_gateway", None)
    include_dev_routes(app)
    yield
    get_settings.cache_clear()


def _sim_mounted() -> bool:
    return bool(getattr(app.state, "dev_routes_mounted", False))


def test_simulator_is_refused_outside_local(monkeypatch: pytest.MonkeyPatch) -> None:
    for env in ("staging", "production"):
        with pytest.raises(ValidationError, match="PAYMENT_SIMULATOR_ENABLED"):
            Settings(
                app_env=env,
                payment_simulator_enabled=True,
                jwt_secret_key="x" * 40,
                public_site_url="https://rawescape.in",
                razorpay_key_secret="s",
                razorpay_webhook_secret="w",
            )
    with pytest.raises(ValidationError, match="not a simulator key"):
        Settings(payment_simulator_enabled=False, razorpay_key_id="rzp_sim_local")
    with pytest.raises(ValidationError, match="requires non-empty"):
        Settings(payment_simulator_enabled=True, razorpay_key_secret="", razorpay_webhook_secret="")


def test_dev_routes_not_mounted_when_disabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PAYMENT_SIMULATOR_ENABLED", "false")
    get_settings.cache_clear()
    mounted_before = _sim_mounted()
    include_dev_routes(app)
    assert _sim_mounted() == mounted_before
    get_settings.cache_clear()


async def _order(client: AsyncClient, ref: str, token: str) -> dict[str, object]:
    # conftest blocks the real gateway by default; use the configured (simulated) one.
    app.dependency_overrides[razorpay_client.get_razorpay_gateway] = (
        razorpay_client.get_razorpay_gateway
    )
    res = await client.post(
        "/api/public/payments/order", params={"token": token}, json={"bookingReference": ref}
    )
    assert res.status_code == 201, res.text
    return res.json()


@pytest.mark.asyncio
async def test_simulated_capture_confirms_once_and_callback_verifies(
    client: AsyncClient, db_session: AsyncSession, simulator: None
) -> None:
    assert _sim_mounted()
    batch, ref, token = await _setup_batch_and_reservation(client, db_session)
    order = await _order(client, ref, token)
    assert order["keyId"] == "rzp_sim_local"
    assert str(order["orderId"]).startswith("order_sim_")

    sim = await client.post(
        SIM_PATH.format(order_id=order["orderId"]),
        json={"outcome": "captured", "duplicateWebhook": True},
    )
    assert sim.status_code == 200, sim.text
    assert sim.headers.get("cache-control") == "no-store"
    body = sim.json()
    assert body["webhookResults"][0] == "processed"
    assert body["webhookResults"][1] != "processed"  # same event id → idempotent replay

    cb = body["callback"]
    verify = await client.post(
        "/api/public/payments/verify",
        params={"token": token},
        json={
            "bookingReference": ref,
            "razorpayOrderId": cb["razorpay_order_id"],
            "razorpayPaymentId": cb["razorpay_payment_id"],
            "razorpaySignature": cb["razorpay_signature"],
        },
    )
    assert verify.status_code in (200, 201), verify.text

    booking = await db_session.scalar(select(Booking).where(Booking.public_reference == ref))
    assert booking is not None
    await db_session.refresh(booking)
    assert booking.status == BookingStatus.CONFIRMED.value
    captured = await db_session.scalar(
        select(func.count())
        .select_from(Payment)
        .where(Payment.booking_id == booking.id, Payment.status == "CAPTURED")
    )
    assert captured == 1
    await db_session.refresh(batch)
    assert (batch.booked_seats, batch.reserved_seats) == (4, 0)


@pytest.mark.asyncio
async def test_simulated_decline_releases_seats_and_forged_callback_fails(
    client: AsyncClient, db_session: AsyncSession, simulator: None
) -> None:
    batch, ref, token = await _setup_batch_and_reservation(client, db_session)
    order = await _order(client, ref, token)
    sim = await client.post(SIM_PATH.format(order_id=order["orderId"]), json={"outcome": "failed"})
    assert sim.status_code == 200, sim.text
    assert sim.json()["callback"] is None

    booking = await db_session.scalar(select(Booking).where(Booking.public_reference == ref))
    assert booking is not None
    await db_session.refresh(booking)
    assert booking.status == BookingStatus.PAYMENT_FAILED.value
    await db_session.refresh(batch)
    assert batch.reserved_seats == 0

    forged = await client.post(
        "/api/public/payments/verify",
        params={"token": token},
        json={
            "bookingReference": ref,
            "razorpayOrderId": order["orderId"],
            "razorpayPaymentId": "pay_sim_forged",
            "razorpaySignature": "0" * 64,
        },
    )
    assert forged.status_code >= 400


@pytest.mark.asyncio
async def test_unknown_order_is_404(client: AsyncClient, simulator: None) -> None:
    res = await client.post(
        SIM_PATH.format(order_id="order_sim_missing"), json={"outcome": "captured"}
    )
    assert res.status_code == 404


@pytest.mark.asyncio
async def test_simulated_refunds_deduplicate_per_payment() -> None:
    from app.integrations.razorpay.simulator import SimulatedRazorpayGateway

    gw = SimulatedRazorpayGateway()
    args = {"amount_paise": 100, "notes": {}, "idempotency_key": "same", "receipt": "r"}
    first = await gw.create_refund(payment_id="pay_sim_a", **args)
    again = await gw.create_refund(payment_id="pay_sim_a", **args)
    other = await gw.create_refund(payment_id="pay_sim_b", **args)
    assert first["id"] == again["id"] and other["id"] != first["id"]
    assert other["payment_id"] == "pay_sim_b"


@pytest.mark.asyncio
async def test_simulated_refund_webhook_settles_admin_refund(
    client: AsyncClient, db_session: AsyncSession, simulator: None
) -> None:
    from app.core.security import create_access_token, hash_password
    from app.models import AdminRoleSlug, AdminUser, Refund
    from app.services.admin_auth import ensure_default_roles

    batch, ref, token = await _setup_batch_and_reservation(client, db_session)
    order = await _order(client, ref, token)
    sim = await client.post(
        SIM_PATH.format(order_id=order["orderId"]), json={"outcome": "captured"}
    )
    assert sim.status_code == 200, sim.text
    booking_id = await db_session.scalar(select(Booking.id).where(Booking.public_reference == ref))

    roles = await ensure_default_roles(db_session)
    finance = AdminUser(
        email="sim-finance@example.test",
        full_name="Finance",
        password_hash=hash_password("Pass12345!"),
        role_id=roles[AdminRoleSlug.FINANCE_MANAGER.value].id,
    )
    db_session.add(finance)
    await db_session.commit()
    access, _ = create_access_token(
        subject=str(finance.id),
        role=AdminRoleSlug.FINANCE_MANAGER.value,
        permissions=["refunds:write"],
    )
    refund = await client.post(
        f"/api/admin/bookings/{booking_id}/refund",
        headers={"Authorization": f"Bearer {access}", "Idempotency-Key": "sim-refund-1"},
        json={"reason": "Customer requested cancellation"},
    )
    assert refund.status_code == 202, refund.text
    assert refund.json()["status"] == "PENDING"
    provider_id = refund.json()["providerRefundId"]

    listed = await client.get("/api/dev/payment-simulator/refunds")
    assert listed.headers.get("cache-control") == "no-store"
    assert {r["id"]: r["status"] for r in listed.json()}[provider_id] == "pending"

    settle = await client.post(f"/api/dev/payment-simulator/refunds/{provider_id}", json={})
    assert settle.status_code == 200, settle.text
    assert settle.json()["webhookResult"] == "processed"
    row = await db_session.scalar(
        select(Refund)
        .where(Refund.provider_refund_id == provider_id)
        .execution_options(populate_existing=True)
    )
    assert row is not None and row.status == "PROCESSED"
    listed = await client.get("/api/dev/payment-simulator/refunds")
    assert {r["id"]: r["status"] for r in listed.json()}[provider_id] == "processed"
    again = await client.post(
        f"/api/dev/payment-simulator/refunds/{provider_id}", json={"outcome": "failed"}
    )
    assert again.status_code == 409

    missing = await client.post("/api/dev/payment-simulator/refunds/rfnd_sim_missing", json={})
    assert missing.status_code == 404
