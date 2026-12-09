"""Trip packages (price tiers): admin management, public exposure, quotes and reservations."""

import uuid
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, Batch, Booking, Trip
from app.services.public_catalog import clean_packages
from tests.test_promo_codes import (
    BOOKINGS_URL,
    QUOTE_URL,
    _auth_headers,
    _batch,
    _booking_payload,
    _promo,
)

KOCHI = {
    "id": "kochi",
    "name": "From Kochi",
    "pickup_location": "Vyttila Hub",
    "price_inr": 3000,
    "advance_amount_inr": 1000,
}
BENGALURU = {
    "id": "bengaluru",
    "name": "From Bengaluru",
    "pickup_location": "Majestic",
    "price_inr": 4000,
    "original_price_inr": 4500,
}


async def _packaged_batch(
    db: AsyncSession, packages: list[dict[str, Any]] | None = None, **kwargs: Any
) -> Batch:
    batch = await _batch(db, **kwargs)
    trip = await db.get(Trip, batch.trip_id)
    assert trip is not None
    trip.packages = [KOCHI, BENGALURU] if packages is None else packages
    await db.commit()
    return batch


def test_clean_packages_skips_invalid_and_duplicate_entries() -> None:
    raw = [
        KOCHI,
        {**KOCHI, "name": "Duplicate id"},
        {"id": "free", "name": "Free", "price_inr": 0},
        {"id": "bad-advance", "name": "Bad", "price_inr": 100, "advance_amount_inr": 100},
        "not a dict",
        BENGALURU,
    ]
    cleaned = clean_packages(raw)
    assert [p["id"] for p in cleaned] == ["kochi", "bengaluru"]
    assert cleaned[0]["name"] == "From Kochi"
    assert clean_packages(None) == []


# ---------------------------------------------------------------- admin management


@pytest.mark.asyncio
async def test_admin_manages_packages_and_public_detail_lists_them(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    batch = await _batch(db_session)
    url = f"/api/admin/trips/{batch.trip_id}"

    res = await client.patch(
        url,
        json={
            "packages": [
                {"name": " From Kochi ", "pickupLocation": "Vyttila Hub", "priceInr": 3000},
                {
                    "id": "bengaluru",
                    "name": "From Bengaluru",
                    "priceInr": 4000,
                    "originalPriceInr": 4500,
                    "advanceAmountInr": 1500,
                    "notes": "AC sleeper bus",
                },
            ]
        },
        headers=headers,
    )
    assert res.status_code == 200, res.text
    packages = res.json()["packages"]
    assert packages[0]["id"].startswith("pkg-")
    assert packages[0]["name"] == "From Kochi"
    assert packages[1]["id"] == "bengaluru"
    assert packages[1]["advanceAmountInr"] == 1500

    detail = (await client.get("/api/public/trips/netravathi-peak")).json()
    assert [p["name"] for p in detail["packages"]] == ["From Kochi", "From Bengaluru"]
    assert detail["packages"][1]["originalPriceInr"] == 4500
    assert detail["packages"][1]["notes"] == "AC sleeper bus"

    # Other edits keep the packages; null removes them.
    await client.patch(url, json={"title": "Netravathi Peak Trek"}, headers=headers)
    assert len((await client.get("/api/public/trips/netravathi-peak")).json()["packages"]) == 2
    cleared = await client.patch(url, json={"packages": None}, headers=headers)
    assert cleared.json()["packages"] == []
    stored = await db_session.get(Trip, batch.trip_id)
    assert stored is not None
    await db_session.refresh(stored)
    assert stored.packages == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "package",
    [
        {"name": "Kochi", "priceInr": 3000, "advanceAmountInr": 3000},
        {"name": "Kochi", "priceInr": 3000, "originalPriceInr": 3000},
        {"name": "Kochi", "priceInr": 0},
        {"name": "  ", "priceInr": 3000},
        {"id": "Not Valid!", "name": "Kochi", "priceInr": 3000},
    ],
)
async def test_admin_rejects_invalid_packages(
    client: AsyncClient, db_session: AsyncSession, package: dict[str, Any]
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    batch = await _batch(db_session)
    res = await client.patch(
        f"/api/admin/trips/{batch.trip_id}", json={"packages": [package]}, headers=headers
    )
    assert res.status_code == 422, res.text


@pytest.mark.asyncio
async def test_admin_rejects_duplicate_package_ids(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    batch = await _batch(db_session)
    res = await client.patch(
        f"/api/admin/trips/{batch.trip_id}",
        json={
            "packages": [
                {"id": "kochi", "name": "A", "priceInr": 3000},
                {"id": "kochi", "name": "B", "priceInr": 3500},
            ]
        },
        headers=headers,
    )
    assert res.status_code == 422


# ---------------------------------------------------------------- quotes


@pytest.mark.asyncio
async def test_quote_requires_a_valid_package_when_trip_has_packages(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _packaged_batch(db_session)
    base = {"batchId": str(batch.id), "seatCount": 2}

    missing = await client.post(QUOTE_URL, json=base)
    assert missing.status_code == 422
    assert missing.json()["error"]["code"] == "invalid_package"

    unknown = await client.post(QUOTE_URL, json={**base, "packageId": "chennai"})
    assert unknown.status_code == 422
    assert unknown.json()["error"]["code"] == "invalid_package"


@pytest.mark.asyncio
async def test_quote_rejects_package_on_trip_without_packages(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session, price=2500)
    res = await client.post(
        QUOTE_URL, json={"batchId": str(batch.id), "seatCount": 1, "packageId": "kochi"}
    )
    assert res.status_code == 422

    fallback = await client.post(QUOTE_URL, json={"batchId": str(batch.id), "seatCount": 2})
    assert fallback.status_code == 200
    assert fallback.json()["unitPriceInr"] == 2500
    assert fallback.json()["packageId"] is None


@pytest.mark.asyncio
async def test_quote_prices_from_package_with_group_discount_and_deposit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _packaged_batch(db_session, price=2500, group_min=4, group_percent=10)

    res = await client.post(
        QUOTE_URL, json={"batchId": str(batch.id), "seatCount": 4, "packageId": "kochi"}
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["packageId"] == "kochi"
    assert body["packageName"] == "From Kochi"
    assert body["unitPriceInr"] == 3000
    assert body["subtotalInr"] == 12000
    assert body["groupDiscountInr"] == 1200
    assert body["totalInr"] == 10800
    # The package's own deposit applies.
    assert body["advanceAmountInr"] == 1000
    assert body["advanceTotalInr"] == 4000
    assert body["balanceAfterAdvanceInr"] == 6800


@pytest.mark.asyncio
async def test_package_without_deposit_falls_back_to_batch_deposit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _packaged_batch(db_session, price=2500)
    batch.advance_amount_inr = 800
    await db_session.commit()

    body = (
        await client.post(
            QUOTE_URL,
            json={"batchId": str(batch.id), "seatCount": 2, "packageId": "bengaluru"},
        )
    ).json()
    assert body["unitPriceInr"] == 4000
    assert body["advanceAmountInr"] == 800
    assert body["advanceTotalInr"] == 1600


@pytest.mark.asyncio
async def test_promo_minimum_subtotal_uses_package_price(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _packaged_batch(db_session, price=2500)
    await _promo(db_session, min_subtotal_inr=7000)
    base = {"batchId": str(batch.id), "seatCount": 2, "promoCode": "MONSOON10"}

    # 2 × ₹3,000 is below the minimum; 2 × ₹4,000 meets it (the batch price never would).
    kochi = (await client.post(QUOTE_URL, json={**base, "packageId": "kochi"})).json()
    assert kochi["promoError"]
    assert kochi["promoDiscountInr"] == 0
    blr = (await client.post(QUOTE_URL, json={**base, "packageId": "bengaluru"})).json()
    assert blr["promoError"] is None
    assert blr["promoDiscountInr"] == 800
    assert blr["totalInr"] == 7200


# ---------------------------------------------------------------- reservations


@pytest.mark.asyncio
async def test_reservation_snapshots_package_and_charges_its_price(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _packaged_batch(db_session, price=2500)

    res = await client.post(
        BOOKINGS_URL,
        json=_booking_payload(
            batch,
            packageId="kochi",
            paymentOption="ADVANCE",
            # A stale general pickup from the dropdown must not override the package's.
            pickupPoint="Indiranagar Metro Station • 21:30",
        ),
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["packageId"] == "kochi"
    assert body["packageName"] == "From Kochi"
    assert body["packagePickupLocation"] == "Vyttila Hub"
    assert body["pickupPoint"] == "Vyttila Hub"
    assert body["unitPriceInr"] == 3000
    assert body["totalAmountInr"] == 6000
    assert body["upfrontAmountInr"] == 2000
    assert body["balanceDueInr"] == 4000

    # The snapshot survives later package edits.
    trip = await db_session.get(Trip, batch.trip_id)
    assert trip is not None
    trip.packages = [{**KOCHI, "name": "Kochi (revised)", "price_inr": 3300}]
    await db_session.commit()
    booking = await db_session.get(Booking, uuid.UUID(body["id"]))
    assert booking is not None
    await db_session.refresh(booking)
    assert booking.package_name == "From Kochi"
    assert booking.unit_price_inr == 3000

    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    listed = (await client.get("/api/admin/bookings", headers=headers)).json()
    row = next(b for b in listed if b["id"] == body["id"])
    assert row["packageName"] == "From Kochi"
    assert row["packagePickupLocation"] == "Vyttila Hub"


@pytest.mark.asyncio
async def test_reservation_rejects_missing_or_unknown_package_without_taking_seats(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _packaged_batch(db_session, seats=10)

    missing = await client.post(BOOKINGS_URL, json=_booking_payload(batch))
    assert missing.status_code == 422
    assert missing.json()["error"]["code"] == "invalid_package"
    unknown = await client.post(BOOKINGS_URL, json=_booking_payload(batch, packageId="nope"))
    assert unknown.status_code == 422

    await db_session.refresh(batch)
    assert batch.reserved_seats == 0


@pytest.mark.asyncio
async def test_idempotent_replay_must_match_the_package(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _packaged_batch(db_session)
    payload = _booking_payload(batch, packageId="kochi", idempotencyKey="pkg-replay-0001")

    first = await client.post(BOOKINGS_URL, json=payload)
    assert first.status_code == 201
    replay = await client.post(BOOKINGS_URL, json=payload)
    assert replay.status_code == 200
    assert replay.json()["id"] == first.json()["id"]

    other = await client.post(BOOKINGS_URL, json={**payload, "packageId": "bengaluru"})
    assert other.status_code == 409
