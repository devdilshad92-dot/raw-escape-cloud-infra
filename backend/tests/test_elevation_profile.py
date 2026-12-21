"""Trek Elevation & Distance Profile: itinerary figures and the details every trek needs."""

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, Trip
from tests.test_promo_codes import _auth_headers
from tests.trail_details import WEATHER_LOCATION

TRIP = {
    "slug": "kedar-profile",
    "title": "Kedar Profile",
    "locationSummary": "Sankri, Uttarakhand",
    "durationLabel": "5D/4N",
    "basePriceInr": 4999,
    "coverImageUrl": "https://example.com/cover.jpg",
    "coverImageAlt": "Kedar",
    **WEATHER_LOCATION,
    "itinerary": [
        {"day": 1, "title": "Drive", "description": "To Sankri.", "altitudeFt": 6400},
        {
            "day": 2,
            "title": "Juda Ka Talab",
            "description": "Forest climb.",
            "altitudeFt": 9100,
            "distanceKm": 4.5,
        },
        {"day": 3, "title": "Rest", "description": "Rest at camp.", "altitudeFt": 9100},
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
    assert (days[2]["altitudeFt"], days[2]["distanceKm"]) == (9100, None)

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


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("change", "expected"),
    [
        ({"latitude": None, "longitude": None}, "weather location"),
        ({"itinerary": []}, "itinerary days"),
        ({"itinerary": [{"day": 1, "title": "A", "description": "B"}]}, "altitude for day 1"),
    ],
)
async def test_treks_need_weather_location_and_daily_altitude(
    client: AsyncClient, db_session: AsyncSession, change: dict[str, object], expected: str
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    incomplete = {**TRIP, **change}
    # Saving as a draft is no way around it.
    for is_published in (True, False):
        refused = await client.post(
            "/api/admin/trips", json={**incomplete, "isPublished": is_published}, headers=headers
        )
        assert refused.status_code == 409
        assert expected in refused.text

    # An older draft can still lack them: the editor gets its content and what is missing.
    created = await client.post(
        "/api/admin/trips", json={**TRIP, "isPublished": False}, headers=headers
    )
    assert created.status_code == 201, created.text
    url = f"/api/admin/trips/{created.json()['id']}"
    draft = await client.patch(url, json=change, headers=headers)
    assert draft.status_code == 200, draft.text
    body = draft.json()
    assert expected in body["missingTrailDetails"][0]
    assert len(body["itinerary"]) == len(incomplete["itinerary"])  # type: ignore[arg-type]

    assert (await client.patch(url, json={"isPublished": True}, headers=headers)).status_code == 409
    fixed = {"isPublished": True, "itinerary": TRIP["itinerary"], **WEATHER_LOCATION}
    published = await client.patch(url, json=fixed, headers=headers)
    assert published.status_code == 200, published.text
    assert published.json()["missingTrailDetails"] == []
    # A published trek cannot lose them again.
    assert (await client.patch(url, json=change, headers=headers)).status_code == 409


@pytest.mark.asyncio
async def test_sea_level_day_counts_as_an_altitude(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    beach = [{"day": 1, "title": "Beach", "description": "Swim.", "altitudeFt": 0}]
    created = await client.post(
        "/api/admin/trips", json={**TRIP, "itinerary": beach}, headers=headers
    )
    assert created.status_code == 201, created.text


@pytest.mark.asyncio
async def test_older_published_trip_stays_editable_and_restorable(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    trip = Trip(
        slug="old-trek",
        title="Old title",
        location_summary="Coorg",
        duration_label="2D/1N",
        base_price_inr=2999,
        cover_image_url="https://example.com/c.jpg",
        cover_image_alt="Cover",
    )
    db_session.add(trip)
    await db_session.commit()
    url = f"/api/admin/trips/{trip.id}"
    season = {"title": "New title", "availabilityStatus": "SEASONALLY_CLOSED"}
    assert (await client.patch(url, json=season, headers=headers)).status_code == 200
    details = {"itinerary": TRIP["itinerary"], **WEATHER_LOCATION}
    assert (await client.patch(url, json=details, headers=headers)).status_code == 200

    # The first version has no trail details: its title comes back, today's details stay.
    first = (await client.get("/api/admin/versions", headers=headers)).json()[-1]["id"]
    detail = (await client.get(f"/api/admin/versions/{first}", headers=headers)).json()
    assert detail["changedFields"] == ["title"]
    restored = await client.post(f"/api/admin/versions/{first}/restore", headers=headers)
    assert restored.status_code == 200, restored.text
    body = (await client.get("/api/admin/trips", headers=headers)).json()[0]
    assert body["title"] == "Old title"
    assert body["missingTrailDetails"] == []


@pytest.mark.asyncio
async def test_route_pin_is_optional_and_validated(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    days = [dict(day) for day in TRIP["itinerary"]]
    for bad in ({"latitude": 10}, {"latitude": -91, "longitude": 65}):
        days[0]["routePin"] = bad
        response = await client.post(
            "/api/admin/trips", json={**TRIP, "itinerary": days}, headers=headers
        )
        assert response.status_code == 422
    pin = {"latitude": 10.5, "longitude": 76.3}
    days[0]["routePin"] = pin
    response = await client.post(
        "/api/admin/trips", json={**TRIP, "itinerary": days}, headers=headers
    )
    assert response.status_code == 201
    detail = (await client.get("/api/public/trips/kedar-profile")).json()
    assert detail["itinerary"][0]["routePin"] == pin
    assert detail["itinerary"][1].get("routePin") is None
