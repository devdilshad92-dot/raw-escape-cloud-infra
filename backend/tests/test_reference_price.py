from datetime import date, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token, hash_password
from app.models import AdminRoleSlug, AdminUser
from app.services.admin_auth import ensure_default_roles
from tests.trail_details import TRAIL_DETAILS


async def _super_admin_headers(db: AsyncSession) -> dict[str, str]:
    roles = await ensure_default_roles(db)
    role = roles[AdminRoleSlug.SUPER_ADMIN.value]
    user = AdminUser(
        email="super@rawescape.in",
        full_name=role.name,
        password_hash=hash_password("AdminPass123!"),
        role_id=role.id,
    )
    db.add(user)
    await db.commit()
    token, _ = create_access_token(
        subject=str(user.id),
        role=role.slug,
        permissions=list(role.permissions or []),
    )
    return {"Authorization": f"Bearer {token}"}


def _trip(**overrides: object) -> dict[str, object]:
    payload: dict[str, object] = {
        "slug": "netravathi-peak",
        "title": "Netravathi Peak Trek",
        "locationSummary": "Chikmagalur, Western Ghats",
        "durationLabel": "2D/1N",
        "basePriceInr": 2599,
        "coverImageUrl": "https://example.com/netravathi.jpg",
        "coverImageAlt": "Netravathi Peak",
        **TRAIL_DETAILS,
    }
    payload.update(overrides)
    return payload


def _batch(trip_id: str, **overrides: object) -> dict[str, object]:
    start = date.today() + timedelta(days=5)
    payload: dict[str, object] = {
        "tripId": trip_id,
        "batchCode": "Batch #38",
        "startDate": start.isoformat(),
        "endDate": (start + timedelta(days=1)).isoformat(),
        "priceInr": 2599,
        "totalSeats": 10,
    }
    payload.update(overrides)
    return payload


@pytest.mark.asyncio
async def test_create_rejects_reference_price_not_above_active_price(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    headers = await _super_admin_headers(db_session)

    for original in (2599, 1999, 0):
        res = await client.post(
            "/api/admin/trips", headers=headers, json=_trip(originalPriceInr=original)
        )
        assert res.status_code == 422, original

    trip = await client.post("/api/admin/trips", headers=headers, json=_trip())
    assert trip.status_code == 201
    assert trip.json()["originalPriceInr"] is None

    bad_batch = await client.post(
        "/api/admin/batches",
        headers=headers,
        json=_batch(trip.json()["id"], originalPriceInr=2599),
    )
    assert bad_batch.status_code == 422
    assert bad_batch.json()["error"]["code"] == "validation_error"


@pytest.mark.asyncio
async def test_reference_price_is_exposed_publicly_and_does_not_change_payment(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    headers = await _super_admin_headers(db_session)
    trip = await client.post("/api/admin/trips", headers=headers, json=_trip(originalPriceInr=3199))
    assert trip.status_code == 201
    assert trip.json()["originalPriceInr"] == 3199
    trip_id = trip.json()["id"]

    batch = await client.post(
        "/api/admin/batches",
        headers=headers,
        json=_batch(trip_id, originalPriceInr=2999),
    )
    assert batch.status_code == 201
    assert batch.json()["originalPriceInr"] == 2999
    batch_id = batch.json()["id"]

    summaries = (await client.get("/api/public/trips")).json()
    assert summaries[0]["originalPriceInr"] == 3199
    assert summaries[0]["originalPriceFormatted"] == "₹3,199"

    detail = (await client.get("/api/public/trips/netravathi-peak")).json()
    assert detail["originalPriceFormatted"] == "₹3,199"
    assert detail["batches"][0]["priceInr"] == 2599
    assert detail["batches"][0]["originalPriceInr"] == 2999
    assert detail["batches"][0]["originalPriceFormatted"] == "₹2,999"

    cards = (await client.get("/api/public/batches")).json()
    assert cards[0]["priceFormatted"] == "₹2,599"
    assert cards[0]["originalPriceFormatted"] == "₹2,999"

    booking = await client.post(
        "/api/public/bookings",
        json={
            "batchId": batch_id,
            "seatCount": 2,
            "leadName": "Rohan",
            "leadEmail": "rohan@example.com",
            "leadPhone": "+919845000011",
        },
    )
    assert booking.status_code == 201
    # Charged amount always comes from the active price, never the reference price.
    assert booking.json()["unitPriceInr"] == 2599
    assert booking.json()["totalAmountInr"] == 5198


@pytest.mark.asyncio
async def test_patch_validates_merged_prices_and_null_clears_reference(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    headers = await _super_admin_headers(db_session)
    trip_id = (
        await client.post("/api/admin/trips", headers=headers, json=_trip(originalPriceInr=3199))
    ).json()["id"]
    batch_id = (
        await client.post(
            "/api/admin/batches",
            headers=headers,
            json=_batch(trip_id, originalPriceInr=2999),
        )
    ).json()["id"]

    # Raising the active price to/above the stored reference is refused.
    raise_price = await client.patch(
        f"/api/admin/batches/{batch_id}", headers=headers, json={"priceInr": 2999}
    )
    assert raise_price.status_code == 409
    assert raise_price.json()["error"]["code"] == "conflict"

    lower_ref = await client.patch(
        f"/api/admin/trips/{trip_id}", headers=headers, json={"originalPriceInr": 2000}
    )
    assert lower_ref.status_code == 409

    # Both fields together are validated as a pair.
    both = await client.patch(
        f"/api/admin/batches/{batch_id}",
        headers=headers,
        json={"priceInr": 3099, "originalPriceInr": 3499},
    )
    assert both.status_code == 200
    assert both.json()["originalPriceInr"] == 3499

    # Explicit null clears the reference price.
    cleared_batch = await client.patch(
        f"/api/admin/batches/{batch_id}", headers=headers, json={"originalPriceInr": None}
    )
    assert cleared_batch.status_code == 200
    assert cleared_batch.json()["originalPriceInr"] is None

    cleared_trip = await client.patch(
        f"/api/admin/trips/{trip_id}", headers=headers, json={"originalPriceInr": None}
    )
    assert cleared_trip.status_code == 200
    assert cleared_trip.json()["originalPriceInr"] is None

    detail = (await client.get("/api/public/trips/netravathi-peak")).json()
    assert detail["originalPriceInr"] is None
    assert detail["originalPriceFormatted"] is None
    assert detail["batches"][0]["originalPriceFormatted"] is None
