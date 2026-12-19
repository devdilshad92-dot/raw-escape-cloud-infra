"""Itinerary day details (L6), public ID stripping, custom meals, and trek choices (L8)."""

import uuid
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import AdminRoleSlug, ContentVersion, ContentVersionResourceType, Trip
from app.schemas.brochure import AdminBrochureRequest
from app.services.brochure.context import build_brochure_context
from tests.test_rbac_team import _make_admin


def _base_trip(**overrides: Any) -> dict[str, Any]:
    data: dict[str, Any] = {
        "slug": f"day-trek-{uuid.uuid4().hex[:6]}",
        "title": "Sample Day Ridge",
        "locationSummary": "Highland Range",
        "durationLabel": "2D/1N",
        "difficulty": "Moderate",
        "basePriceInr": 4200,
        "coverImageUrl": "https://example.com/cover.jpg",
        "coverImageAlt": "Cover",
        "latitude": 12.5,
        "longitude": 75.5,
        "itinerary": [
            {
                "day": 1,
                "title": "Base to Ridge",
                "description": "Walk through forest.",
                "altitudeFt": 5200,
            }
        ],
    }
    data.update(overrides)
    return data


async def _make_place(
    client: AsyncClient,
    headers: dict[str, str],
    *,
    name: str,
    is_public: bool,
    verify: bool = False,
) -> dict[str, Any]:
    created = await client.post(
        "/api/admin/locations",
        headers=headers,
        json={
            "name": name,
            "types": ["CAMPSITE"],
            "latitude": 12.5,
            "longitude": 75.5,
            "elevationM": 1500,
            "source": "Survey record",
            "isPublic": is_public,
            "confirmDuplicate": True,
        },
    )
    assert created.status_code == 201, created.text
    place = created.json()
    if verify:
        verified = await client.post(f"/api/admin/locations/{place['id']}/verify", headers=headers)
        assert verified.status_code == 200
        place = verified.json()
    return place


@pytest.mark.asyncio
async def test_old_days_unchanged_and_custom_meals_brochure(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    res = await client.post("/api/admin/trips", headers=ops, json=_base_trip())
    assert res.status_code == 201, res.text
    trip_data = res.json()
    day = trip_data["itinerary"][0]
    assert day["altitudeFt"] == 5200
    assert day["waypoints"] == []
    assert day["terrain"] == []
    assert day["transport"] == []
    assert day["meals"] == []
    assert trip_data["dietOptions"] == []
    assert trip_data["bestSeasons"] == []

    # Custom meals: standard four come first in canonical order, then custom in given order.
    updated = await client.patch(
        f"/api/admin/trips/{trip_data['id']}",
        headers=ops,
        json={
            "itinerary": [
                {
                    "day": 1,
                    "title": "Summit",
                    "description": "Climb.",
                    "altitudeFt": 6100,
                    "durationHours": 6.5,
                    "meals": ["Packed lunch", "Dinner", "breakfast", "Tea and coffee", "DINNER"],
                    "terrain": ["  Rocky ", "rocky", "Snow"],
                    "transport": ["Jeep", "  jeep ", "Local transfer"],
                    "notes": "  Carry   poles. ",
                }
            ],
            "dietOptions": ["Vegetarian", "  vegetarian ", "Jain food"],
            "bestSeasons": ["Winter", "winter", "Autumn"],
        },
    )
    assert updated.status_code == 200, updated.text
    u_day = updated.json()["itinerary"][0]
    assert u_day["meals"] == ["Breakfast", "Dinner", "Packed lunch", "Tea and coffee"]
    assert u_day["terrain"] == ["Rocky", "Snow"]
    assert u_day["transport"] == ["Jeep", "Local transfer"]
    assert u_day["notes"] == "Carry poles."
    assert updated.json()["dietOptions"] == ["Vegetarian", "Jain food"]
    assert updated.json()["bestSeasons"] == ["Winter", "Autumn"]

    orm_trip = await db_session.get(Trip, uuid.UUID(trip_data["id"]))
    assert orm_trip is not None
    ctx, _ = build_brochure_context(
        trip=orm_trip,
        batches=[],
        settings_row=None,
        reviews=[],
        options=AdminBrochureRequest(),
        site_url="https://example.org",
        today=today_ist(),
        is_custom_quote=False,
    )
    assert "Packed lunch" in ctx["trip"]["itinerary"][0]["meals"]
    assert "Tea and coffee" in ctx["trip"]["itinerary"][0]["meals"]


@pytest.mark.asyncio
async def test_day_place_visibility_stored_ids_and_public_no_leak(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, content_headers = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)

    pub_place = await _make_place(
        client, super_headers, name="Open Camp", is_public=True, verify=True
    )
    priv_place = await _make_place(
        client, super_headers, name="Private Camp", is_public=False, verify=False
    )

    # Content manager cannot link a private place in a day.
    denied = await client.post(
        "/api/admin/trips",
        headers=content_headers,
        json=_base_trip(
            itinerary=[
                {
                    "day": 1,
                    "title": "Start",
                    "description": "Walk.",
                    "altitudeFt": 4000,
                    "start": {"locationId": priv_place["id"], "name": "Private Camp"},
                }
            ]
        ),
    )
    assert denied.status_code == 404
    assert denied.json()["error"]["message"] == "A linked place was not found."

    # Super admin saves a trek referencing both private and public places.
    created = await client.post(
        "/api/admin/trips",
        headers=super_headers,
        json=_base_trip(
            itinerary=[
                {
                    "day": 1,
                    "title": "Traverse",
                    "description": "Ridge walk.",
                    "altitudeFt": 6500,
                    "start": {
                        "locationId": pub_place["id"],
                        "name": "Open Camp",
                        "elevationM": 1500,
                    },
                    "end": {"locationId": priv_place["id"], "name": "Private Camp"},
                    "highestPoint": {"locationId": priv_place["id"], "name": "Peak Top"},
                    "waypoints": [{"locationId": priv_place["id"], "name": "Midpoint"}],
                }
            ]
        ),
    )
    assert created.status_code == 201, created.text
    trip = created.json()

    # Location ID is stored as a string inside the JSON column.
    orm_trip = await db_session.get(Trip, uuid.UUID(trip["id"]))
    assert orm_trip is not None
    assert isinstance(orm_trip.itinerary[0]["end"]["location_id"], str)

    # Content manager may keep the already-stored private place ID when saving other changes.
    kept = await client.patch(
        f"/api/admin/trips/{trip['id']}",
        headers=content_headers,
        json={"itinerary": trip["itinerary"], "title": "Updated Day Ridge"},
    )
    assert kept.status_code == 200, kept.text

    # Public trip detail must never expose locationId anywhere in itinerary.
    public_detail = (await client.get(f"/api/public/trips/{trip['slug']}")).json()
    pub_day = public_detail["itinerary"][0]
    for field in ("start", "end", "highestPoint"):
        assert "locationId" not in pub_day[field]
        assert "location_id" not in pub_day[field]
    assert "locationId" not in pub_day["waypoints"][0]

    # Version preview must not leak locationId either.
    db_session.add(
        ContentVersion(
            resource_type=ContentVersionResourceType.TRIP.value,
            resource_id=trip["id"],
            snapshot={
                "title": "Old",
                "itinerary": [
                    {
                        "day": 1,
                        "title": "Old",
                        "description": "Old",
                        "altitude_ft": 5000,
                        "start": {"location_id": priv_place["id"], "name": "Private Camp"},
                    }
                ],
            },
        )
    )
    await db_session.commit()
    versions = (
        await client.get(
            "/api/admin/versions",
            headers=content_headers,
            params={"resourceType": "TRIP", "resourceId": trip["id"]},
        )
    ).json()
    assert versions
    preview = (
        await client.get(f"/api/admin/versions/{versions[0]['id']}", headers=content_headers)
    ).json()
    assert "location_id" not in preview["snapshot"]["itinerary"][0]["start"]
    assert "locationId" not in preview["snapshot"]["itinerary"][0]["start"]


@pytest.mark.asyncio
async def test_version_restore_without_diet_or_season_keeps_current_values(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    created = (
        await client.post(
            "/api/admin/trips",
            headers=super_headers,
            json=_base_trip(dietOptions=["Vegan"], bestSeasons=["Winter"]),
        )
    ).json()
    old_version = ContentVersion(
        resource_type=ContentVersionResourceType.TRIP.value,
        resource_id=created["id"],
        snapshot={"title": "Restored Title"},
    )
    db_session.add(old_version)
    await db_session.commit()

    restored = await client.post(
        f"/api/admin/versions/{old_version.id}/restore", headers=super_headers
    )
    assert restored.status_code == 200, restored.text
    after = (await client.get("/api/admin/trips", headers=super_headers)).json()
    row = next(t for t in after if t["id"] == created["id"])
    assert row["title"] == "Restored Title"
    assert row["dietOptions"] == ["Vegan"]
    assert row["bestSeasons"] == ["Winter"]
