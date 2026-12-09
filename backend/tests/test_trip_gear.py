"""Trip gear rate card and checkout gear add-ons: admin management, pricing and payment."""

import uuid
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.integrations.razorpay.client import get_razorpay_gateway
from app.main import app
from app.models import AdminRoleSlug, Batch, Booking, Trip
from app.services.public_catalog import clean_gear_items
from tests.test_payments import FakeRazorpayGateway
from tests.test_promo_codes import (
    BOOKINGS_URL,
    QUOTE_URL,
    _auth_headers,
    _batch,
    _booking_payload,
)

POLES = {"id": "poles", "name": "Trekking poles", "rent_price_inr": 150, "buy_price_inr": 900}
SHOES = {"id": "shoes", "name": "Trek shoes", "rent_price_inr": 300}
SOCKS = {"id": "socks", "name": "Woollen socks", "buy_price_inr": 200, "notes": "Pair"}


async def _gear_batch(
    db: AsyncSession, gear: list[dict[str, Any]] | None = None, **kwargs: Any
) -> Batch:
    batch = await _batch(db, **kwargs)
    trip = await db.get(Trip, batch.trip_id)
    assert trip is not None
    trip.gear_items = [POLES, SHOES, SOCKS] if gear is None else gear
    await db.commit()
    return batch


def test_clean_gear_items_skips_invalid_rows() -> None:
    raw = [
        POLES,
        {"id": "nothing", "name": "No prices"},
        {**POLES, "name": "Duplicate id"},
        {"id": "free", "name": "Free", "rent_price_inr": 0},
        SOCKS,
    ]
    assert [g["id"] for g in clean_gear_items(raw)] == ["poles", "socks"]


# ---------------------------------------------------------------- admin rate card


@pytest.mark.asyncio
async def test_admin_manages_gear_items_and_trip_page_lists_them(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    batch = await _batch(db_session)
    url = f"/api/admin/trips/{batch.trip_id}"

    res = await client.patch(
        url,
        json={
            "gearItems": [
                {"name": " Trekking poles ", "rentPriceInr": 150, "buyPriceInr": 900},
                {"id": "socks", "name": "Woollen socks", "buyPriceInr": 200, "notes": "Pair"},
            ]
        },
        headers=headers,
    )
    assert res.status_code == 200, res.text
    items = res.json()["gearItems"]
    assert items[0]["id"].startswith("gear-")
    assert items[0]["name"] == "Trekking poles"
    assert items[1] == {
        "id": "socks",
        "name": "Woollen socks",
        "rentPriceInr": None,
        "buyPriceInr": 200,
        "notes": "Pair",
    }

    detail = (await client.get("/api/public/trips/netravathi-peak")).json()
    assert [g["name"] for g in detail["gearItems"]] == ["Trekking poles", "Woollen socks"]

    cleared = await client.patch(url, json={"gearItems": None}, headers=headers)
    assert cleared.json()["gearItems"] == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "items",
    [
        [{"name": "Poles"}],
        [{"name": "Poles", "rentPriceInr": 0}],
        [{"name": " ", "rentPriceInr": 100}],
        [{"id": "a", "name": "A", "rentPriceInr": 1}, {"id": "a", "name": "B", "rentPriceInr": 1}],
    ],
)
async def test_admin_rejects_invalid_gear_items(
    client: AsyncClient, db_session: AsyncSession, items: list[dict[str, Any]]
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    batch = await _batch(db_session)
    res = await client.patch(
        f"/api/admin/trips/{batch.trip_id}", json={"gearItems": items}, headers=headers
    )
    assert res.status_code == 422, res.text


# ---------------------------------------------------------------- quotes


@pytest.mark.asyncio
async def test_quote_adds_undiscounted_gear_after_discounts(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _gear_batch(db_session, price=2000, group_min=2, group_percent=10)

    res = await client.post(
        QUOTE_URL,
        json={
            "batchId": str(batch.id),
            "seatCount": 2,
            "gear": [
                {"itemId": "poles", "mode": "RENT", "quantity": 2},
                {"itemId": "socks", "mode": "BUY", "quantity": 1},
            ],
        },
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["subtotalInr"] == 4000
    assert body["groupDiscountInr"] == 400
    assert body["fareTotalInr"] == 3600
    assert body["addonsTotalInr"] == 500
    assert body["totalInr"] == 4100
    assert body["gearAddons"] == [
        {
            "itemId": "poles",
            "name": "Trekking poles",
            "mode": "RENT",
            "quantity": 2,
            "unitPriceInr": 150,
            "lineTotalInr": 300,
        },
        {
            "itemId": "socks",
            "name": "Woollen socks",
            "mode": "BUY",
            "quantity": 1,
            "unitPriceInr": 200,
            "lineTotalInr": 200,
        },
    ]


@pytest.mark.asyncio
async def test_quote_without_gear_is_unchanged(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _gear_batch(db_session, price=2500)
    body = (await client.post(QUOTE_URL, json={"batchId": str(batch.id), "seatCount": 1})).json()
    assert body["addonsTotalInr"] == 0
    assert body["gearAddons"] == []
    assert body["fareTotalInr"] == body["totalInr"] == 2500


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("gear", "status"),
    [
        ([{"itemId": "tent", "mode": "RENT", "quantity": 1}], 422),
        # Shoes are rent-only, socks are buy-only.
        ([{"itemId": "shoes", "mode": "BUY", "quantity": 1}], 422),
        ([{"itemId": "socks", "mode": "RENT", "quantity": 1}], 422),
        ([{"itemId": "poles", "mode": "RENT", "quantity": 0}], 422),
        ([{"itemId": "poles", "mode": "RENT", "quantity": 21}], 422),
        ([{"itemId": "poles", "mode": "LEASE", "quantity": 1}], 422),
        (
            [
                {"itemId": "poles", "mode": "RENT", "quantity": 1},
                {"itemId": "poles", "mode": "RENT", "quantity": 2},
            ],
            422,
        ),
        # Renting and buying the same item are separate lines.
        (
            [
                {"itemId": "poles", "mode": "RENT", "quantity": 1},
                {"itemId": "poles", "mode": "BUY", "quantity": 1},
            ],
            200,
        ),
    ],
)
async def test_quote_validates_gear_against_the_rate_card(
    client: AsyncClient, db_session: AsyncSession, gear: list[dict[str, Any]], status: int
) -> None:
    batch = await _gear_batch(db_session)
    res = await client.post(
        QUOTE_URL, json={"batchId": str(batch.id), "seatCount": 1, "gear": gear}
    )
    assert res.status_code == status, res.text
    if status == 422 and res.json().get("error", {}).get("code") == "invalid_gear":
        assert res.json()["error"]["message"]


# ---------------------------------------------------------------- reservations and payment


@pytest.mark.asyncio
async def test_reservation_stores_itemized_addons_and_server_total(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _gear_batch(db_session, price=2500)
    payload = _booking_payload(
        batch,
        seatCount=2,
        gear=[{"itemId": "shoes", "mode": "RENT", "quantity": 2}],
        # Client-sent prices are not part of the contract and are ignored.
        addonsTotalInr=1,
    )
    res = await client.post(BOOKINGS_URL, json=payload)
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["addonsTotalInr"] == 600
    assert body["subtotalInr"] == 5000
    assert body["totalAmountInr"] == 5600
    assert body["upfrontAmountInr"] == 5600
    assert body["gearAddons"][0]["lineTotalInr"] == 600

    # The snapshot survives later rate-card changes.
    trip = await db_session.get(Trip, batch.trip_id)
    assert trip is not None
    trip.gear_items = [{**SHOES, "rent_price_inr": 999}]
    await db_session.commit()
    booking = await db_session.get(Booking, uuid.UUID(body["id"]))
    assert booking is not None
    await db_session.refresh(booking)
    assert booking.addons_total_inr == 600
    assert booking.gear_addons[0]["unit_price_inr"] == 300

    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    listed = (await client.get("/api/admin/bookings", headers=headers)).json()
    row = next(b for b in listed if b["id"] == body["id"])
    assert row["addonsTotalInr"] == 600
    assert row["gearAddons"][0]["name"] == "Trek shoes"


@pytest.mark.asyncio
async def test_unknown_gear_fails_reservation_without_holding_seats(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _gear_batch(db_session, seats=10)
    res = await client.post(
        BOOKINGS_URL,
        json=_booking_payload(batch, gear=[{"itemId": "tent", "mode": "RENT", "quantity": 1}]),
    )
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "invalid_gear"
    await db_session.refresh(batch)
    assert batch.reserved_seats == 0


@pytest.mark.asyncio
async def test_advance_booking_charges_deposit_plus_addons_now(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    gateway = FakeRazorpayGateway()
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway
    batch = await _gear_batch(db_session, price=6000)
    batch.advance_amount_inr = 1500
    await db_session.commit()
    gear = [{"itemId": "poles", "mode": "BUY", "quantity": 1}]

    quote = (
        await client.post(QUOTE_URL, json={"batchId": str(batch.id), "seatCount": 2, "gear": gear})
    ).json()
    assert quote["totalInr"] == 12900
    assert quote["advanceTotalInr"] == 3900
    assert quote["balanceAfterAdvanceInr"] == 9000

    reservation = (
        await client.post(
            BOOKINGS_URL,
            json=_booking_payload(batch, gear=gear, paymentOption="ADVANCE"),
        )
    ).json()
    assert reservation["totalAmountInr"] == 12900
    assert reservation["upfrontAmountInr"] == 3900
    assert reservation["balanceDueInr"] == 9000

    order = await client.post(
        "/api/public/payments/order",
        params={"token": reservation["lookupToken"]},
        json={"bookingReference": reservation["publicReference"]},
    )
    assert order.status_code == 201, order.text
    assert order.json()["amountPaise"] == 390000


@pytest.mark.asyncio
async def test_idempotent_replay_must_match_the_gear(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _gear_batch(db_session)
    gear = [
        {"itemId": "poles", "mode": "RENT", "quantity": 2},
        {"itemId": "socks", "mode": "BUY", "quantity": 1},
    ]
    payload = _booking_payload(batch, gear=gear, idempotencyKey="gear-replay-0001")

    first = await client.post(BOOKINGS_URL, json=payload)
    assert first.status_code == 201
    # Same lines in another order replay the same booking.
    replay = await client.post(BOOKINGS_URL, json={**payload, "gear": list(reversed(gear))})
    assert replay.status_code == 200
    assert replay.json()["id"] == first.json()["id"]

    changed = await client.post(
        BOOKINGS_URL, json={**payload, "gear": [{**gear[0], "quantity": 3}, gear[1]]}
    )
    assert changed.status_code == 409


@pytest.mark.asyncio
async def test_database_rejects_total_that_ignores_addons(
    db_session: AsyncSession,
) -> None:
    batch = await _batch(db_session)
    db_session.add(
        Booking(
            public_reference="RE-GEARBAD1",
            batch_id=batch.id,
            status="RESERVED",
            seat_count=1,
            unit_price_inr=2500,
            subtotal_inr=2500,
            addons_total_inr=300,
            total_amount_inr=2500,
            upfront_amount_inr=2500,
            lead_name="Asha",
            lead_email="asha@example.com",
            lead_phone="+919800000000",
        )
    )
    with pytest.raises(IntegrityError):
        await db_session.commit()
