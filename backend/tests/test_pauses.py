"""Pausing online payments, promo codes, squad codes, loyalty points and travel credit."""

import uuid
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.integrations.razorpay.client import get_razorpay_gateway
from app.main import app
from app.models import AdminRoleSlug, AuditLog, Booking, SiteSettings
from tests.test_booking_actions import _make_admin, _seed_booking
from tests.test_cancellations import _cancel, _group
from tests.test_loyalty import _customer_with_points, _desk_payload
from tests.test_payments import (
    FakeRazorpayGateway,
    _setup_batch_and_reservation,
    _sign_checkout,
    razorpay_secrets,  # noqa: F401
)
from tests.test_post_booking_addons import EMAIL, _confirmed_booking, _order_url
from tests.test_promo_codes import _batch, _booking_payload, _promo
from tests.test_travel_credits_and_moves import _another_batch, _issue, _key, _switch_on

URL = "/api/admin/online-booking/pauses"


async def _settings(db: AsyncSession, **values: Any) -> SiteSettings:
    row = SiteSettings(site_title="Raw Escape", hero_headline="Trek", **values)
    db.add(row)
    await db.commit()
    return row


async def _pause(client: AsyncClient, headers: dict[str, str], **values: bool) -> None:
    res = await client.patch(URL, headers=headers, json=values)
    assert res.status_code == 200, res.text


@pytest.mark.asyncio
async def test_who_may_pause_what_and_only_sent_fields_change(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _settings(db_session)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, boss = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)

    assert (await client.patch(URL, json={"promoCodesPaused": True})).status_code == 401
    refused = await client.patch(URL, headers=finance, json={"promoCodesPaused": True})
    assert refused.status_code == 403
    for name in ("loyaltyPaused", "travelCreditPaused"):
        mixed = {"promoCodesPaused": True, name: True}
        assert (await client.patch(URL, headers=ops, json=mixed)).status_code == 403
        await _pause(client, boss, **{name: True})

    await _pause(client, ops, promoCodesPaused=True)
    await _pause(client, ops, promoCodesPaused=True)
    state = (await client.get("/api/admin/online-booking", headers=ops)).json()
    assert state["enabled"] is True
    assert {k: v for k, v in state.items() if k.endswith("Paused")} == {
        "onlinePaymentsPaused": False,
        "promoCodesPaused": True,
        "squadReferralsPaused": False,
        "groupDiscountsPaused": False,
        "loyaltyPaused": True,
        "travelCreditPaused": True,
    }
    # Saying the same thing twice is logged once.
    logged = await db_session.scalar(
        select(func.count(AuditLog.id)).where(AuditLog.action == "settings.pauses_updated")
    )
    assert logged == 3
    items = (await client.get("/api/admin/attention", headers=ops)).json()
    items = items["items"] if isinstance(items, dict) else items
    assert "Paused: promo codes, loyalty points, travel credit" in [i["title"] for i in items]


@pytest.mark.asyncio
async def test_paused_payments_stop_new_orders_but_record_money_already_paid(
    client: AsyncClient,
    db_session: AsyncSession,
    razorpay_secrets: dict[str, str],  # noqa: F811
) -> None:
    await _settings(db_session)
    gateway = FakeRazorpayGateway()
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    batch, ref, token = await _setup_batch_and_reservation(client, db_session)
    order = {"params": {"token": token}, "json": {"bookingReference": ref}}
    opened = await client.post("/api/public/payments/order", **order)
    assert opened.status_code == 201

    await _pause(client, ops, onlinePaymentsPaused=True)
    public = (await client.get("/api/public/settings")).json()
    assert (public["onlinePaymentsEnabled"], public["onlineBookingEnabled"]) == (False, True)

    # Even an order that is already open is not handed out again.
    again = await client.post("/api/public/payments/order", **order)
    assert again.status_code == 409
    assert "contact us" in again.json()["error"]["message"]
    hold = await client.post(
        "/api/public/bookings", json=_booking_payload(batch, leadPhone="+919800000009")
    )
    assert hold.status_code == 409
    assert gateway.order_counter == 1

    # The customer who was already paying is still confirmed.
    paid = await client.post(
        "/api/public/payments/verify",
        params={"token": token},
        json={
            "bookingReference": ref,
            "razorpayOrderId": "order_test_1",
            "razorpayPaymentId": "pay_1",
            "razorpaySignature": _sign_checkout(
                "order_test_1", "pay_1", razorpay_secrets["key_secret"]
            ),
        },
    )
    assert paid.status_code == 200, paid.text
    booking = await db_session.scalar(select(Booking).where(Booking.public_reference == ref))
    assert booking is not None
    await db_session.refresh(booking)
    assert booking.status == "CONFIRMED"

    # Staff can still book seats and are not offered a link that would not work.
    desk = await client.post(
        "/api/admin/bookings/offline",
        headers=ops,
        json={
            "batchId": str(batch.id),
            "seatCount": 1,
            "leadName": "Meera",
            "leadPhone": "+919800000010",
        },
    )
    assert desk.status_code == 201, desk.text
    owing = await _seed_booking(db_session, batch, total_inr=6000, balance_due_inr=3000)
    link = f"/api/admin/bookings/{owing.id}/payment-link-shared"
    assert (await client.post(link, headers=ops)).status_code == 409
    balance = {"email": owing.lead_email}
    balance_url = f"/api/public/bookings/{owing.public_reference}/balance/order"
    assert (await client.post(balance_url, params=balance)).status_code == 409

    await _pause(client, ops, onlinePaymentsPaused=False)
    assert (await client.post(link, headers=ops)).status_code == 200
    assert (await client.post(balance_url, params=balance)).status_code == 201


@pytest.mark.asyncio
async def test_paused_payments_stop_gear_orders_too(
    client: AsyncClient,
    db_session: AsyncSession,
    razorpay_secrets: dict[str, str],  # noqa: F811
) -> None:
    await _confirmed_booking(db_session)
    app.dependency_overrides[get_razorpay_gateway] = lambda: FakeRazorpayGateway()
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    order = {
        "params": {"email": EMAIL},
        "json": {"items": [{"itemId": "shoes", "mode": "RENT", "quantity": 1}]},
    }
    await _pause(client, ops, onlinePaymentsPaused=True)
    assert (await client.post(_order_url(), **order)).status_code == 409
    await _pause(client, ops, onlinePaymentsPaused=False)
    resumed = await client.post(_order_url(), **order)
    assert resumed.status_code == 201, resumed.text


@pytest.mark.asyncio
async def test_paused_promo_and_squad_codes_give_no_discount(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _settings(db_session, enable_squad_referrals=True, referral_discount_inr=200)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    batch = await _batch(db_session)
    await _promo(db_session)
    friend = await _seed_booking(db_session, batch, total_inr=2500)
    friend.squad_referral_code = "SQUAD-ABC234"
    await db_session.commit()

    async def total(code: str) -> tuple[int, str | None]:
        res = await client.post(
            "/api/public/pricing/quote",
            json={"batchId": str(batch.id), "seatCount": 2, "promoCode": code},
        )
        return res.json()["totalInr"], res.json()["promoError"]

    assert await total("MONSOON10") == (4500, None)
    assert await total("SQUAD-ABC234") == (4800, None)

    await _pause(client, ops, promoCodesPaused=True)
    assert await total("MONSOON10") == (5000, "Promo codes are paused for now.")
    assert await total("SQUAD-ABC234") == (4800, None)
    refused = await client.post(
        "/api/public/bookings", json=_booking_payload(batch, promoCode="MONSOON10")
    )
    assert refused.status_code >= 400
    public = (await client.get("/api/public/settings")).json()
    assert (public["promoCodesEnabled"], public["enableSquadReferrals"]) == (False, True)

    await _pause(client, ops, squadReferralsPaused=True)
    assert (await total("SQUAD-ABC234"))[0] == 5000
    assert (await client.get("/api/public/settings")).json()["enableSquadReferrals"] is False

    # Resuming brings back what was set before.
    await _pause(client, ops, promoCodesPaused=False, squadReferralsPaused=False)
    assert await total("MONSOON10") == (4500, None)
    assert await total("SQUAD-ABC234") == (4800, None)


@pytest.mark.asyncio
async def test_paused_group_discount_is_left_out_everywhere(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _settings(db_session)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    batch = await _batch(db_session, group_min=2, group_percent=10)
    await db_session.refresh(batch, ["trip"])
    batch.trip.group_discount_label = "Groups save 10%"
    await db_session.commit()
    trip_url = "/api/public/trips/netravathi-peak"
    booked = await client.post("/api/public/bookings", json=_booking_payload(batch))
    assert booked.json()["totalAmountInr"] == 4500

    async def seen() -> tuple[object, ...]:
        quote = await client.post(
            "/api/public/pricing/quote", json={"batchId": str(batch.id), "seatCount": 2}
        )
        desk = await client.post(
            "/api/admin/bookings/offline",
            headers=ops,
            json={
                "batchId": str(batch.id),
                "seatCount": 2,
                "leadName": "Meera",
                "leadPhone": "+919800000010",
            },
        )
        assert desk.status_code == 201, desk.text
        trip = (await client.get(trip_url)).json()
        listed = (await client.get("/api/public/trips")).json()[0]
        return (
            quote.json()["totalInr"],
            quote.json()["groupDiscountMinSeats"],
            desk.json()["totalAmountInr"],
            trip["groupDiscountMinSeats"],
            trip["groupDiscountPercent"],
            trip["groupDiscountLabel"],
            listed["groupDiscountLabel"],
        )

    normal = (4500, 2, 4500, 2, 10, "Groups save 10%", "Groups save 10%")
    assert await seen() == normal
    await _pause(client, ops, groupDiscountsPaused=True)
    assert await seen() == (5000, None, 5000, None, None, None, None)
    other = _booking_payload(batch, leadEmail="new@example.com", leadPhone="+919800000077")
    assert (await client.post("/api/public/bookings", json=other)).json()["totalAmountInr"] == 5000

    # The earlier booking keeps its price, and resuming brings the trek's own discount back.
    first = await db_session.scalar(
        select(Booking).where(Booking.public_reference == booked.json()["publicReference"])
    )
    assert first is not None and first.total_amount_inr == 4500
    await _pause(client, ops, groupDiscountsPaused=False)
    assert await seen() == normal


@pytest.mark.asyncio
async def test_paused_points_stay_with_the_customer(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _settings(
        db_session,
        loyalty_config={
            "enabled": True,
            "points_per_1000_inr": 10,
            "inr_per_point": 1,
            "max_redeem_percent": 50,
        },
    )
    _, boss = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    batch = await _batch(db_session)
    phone = "+919845000044"
    await _customer_with_points(db_session, phone, 300)
    body = _desk_payload(batch.id, phone, 100)

    await _pause(client, boss, loyaltyPaused=True)
    refused = await client.post("/api/admin/bookings/offline", headers=boss, json=body)
    assert refused.status_code == 409
    assert "paused" in refused.json()["error"]["message"]

    await _pause(client, boss, loyaltyPaused=False)
    used = await client.post("/api/admin/bookings/offline", headers=boss, json=body)
    assert used.status_code == 201, used.text


@pytest.mark.asyncio
async def test_paused_credit_is_neither_given_nor_used(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _switch_on(db_session)
    batch, booking, people = await _group(db_session)
    _, boss = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    done = await _cancel(
        client, booking.id, boss, {"travelerIds": [str(people[0])], "chargeInr": 0}
    )
    cancellation = done.json()["cancellation"]["id"]
    credit = (await _issue(client, boss, booking, cancellation, 100000)).json()["issued"][0]
    later = await _seed_booking(
        db_session, await _another_batch(db_session, batch), balance_due_inr=6000
    )
    later.customer_id = uuid.UUID(credit["customerId"])
    await db_session.commit()
    url = f"/api/admin/bookings/{later.id}/travel-credits"
    body = {"creditId": credit["id"], "amountInr": 500}

    await _pause(client, boss, travelCreditPaused=True)
    assert (await _issue(client, boss, booking, cancellation, 100000)).status_code == 409
    assert (
        await client.post(f"{url}/redeem", headers=_key(boss), json=body)
    ).status_code == 409
    shown = (await client.get(url, headers=boss)).json()
    assert (shown["enabled"], shown["usable"]) == (False, [])

    await _pause(client, boss, travelCreditPaused=False)
    used = await client.post(f"{url}/redeem", headers=_key(boss), json=body)
    assert used.status_code == 200, used.text
