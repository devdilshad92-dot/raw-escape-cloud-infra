"""Trek Elevation & Distance Profile: itinerary figures and the per-trip toggle."""

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug
from tests.test_promo_codes import _auth_headers

TRIP = {
    "slug": "kedar-profile",
    "title": "Kedar Profile",
    "locationSummary": "Sankri, Uttarakhand",
    "durationLabel": "5D/4N",
    "basePriceInr": 4999,
    "coverImageUrl": "https://example.com/cover.jpg",
    "coverImageAlt": "Kedar",
    "itinerary": [
        {"day": 1, "title": "Drive", "description": "To Sankri.", "altitudeFt": 6400},
        {
            "day": 2,
            "title": "Juda Ka Talab",
            "description": "Forest climb.",
            "altitudeFt": 9100,
            "distanceKm": 4.5,
        },
        {"day": 3, "title": "Rest", "description": "No figures this day."},
    ],
}


@pytest.mark.asyncio
async def test_itinerary_figures_and_toggle_round_trip(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    created = await client.post(
        "/api/admin/trips", json={**TRIP, "showElevationProfile": True}, headers=headers
    )
    assert created.status_code == 201, created.text
    assert created.json()["showElevationProfile"] is True

    detail = (await client.get("/api/public/trips/kedar-profile")).json()
    assert detail["showElevationProfile"] is True
    days = detail["itinerary"]
    assert (days[0]["altitudeFt"], days[0]["distanceKm"]) == (6400, None)
    assert (days[1]["altitudeFt"], days[1]["distanceKm"]) == (9100, 4.5)
    assert (days[2]["altitudeFt"], days[2]["distanceKm"]) == (None, None)

    trip_url = f"/api/admin/trips/{created.json()['id']}"
    # Leaving the toggle out (or sending null) keeps it; false switches it off.
    kept = await client.patch(trip_url, json={"showElevationProfile": None}, headers=headers)
    assert kept.status_code == 200, kept.text
    assert kept.json()["showElevationProfile"] is True
    off = await client.patch(trip_url, json={"showElevationProfile": False}, headers=headers)
    assert off.json()["showElevationProfile"] is False
    detail = (await client.get("/api/public/trips/kedar-profile")).json()
    assert detail["showElevationProfile"] is False


@pytest.mark.asyncio
async def test_toggle_defaults_off(client: AsyncClient, db_session: AsyncSession) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    created = await client.post("/api/admin/trips", json=TRIP, headers=headers)
    assert created.json()["showElevationProfile"] is False
    detail = (await client.get("/api/public/trips/kedar-profile")).json()
    assert detail["showElevationProfile"] is False


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "figures",
    [{"altitudeFt": -1}, {"altitudeFt": 30001}, {"distanceKm": -0.5}, {"distanceKm": 101}],
)
async def test_out_of_range_figures_are_rejected(
    client: AsyncClient, db_session: AsyncSession, figures: dict[str, float]
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    day = {"day": 1, "title": "Day", "description": "Walk.", **figures}
    response = await client.post(
        "/api/admin/trips", json={**TRIP, "itinerary": [day]}, headers=headers
    )
    assert response.status_code == 422
