"""Trail conditions on trips and the cached Open-Meteo base-camp forecast."""

from collections.abc import Iterator
from typing import Any

import httpx
import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.integrations.weather import open_meteo
from app.models import AdminRoleSlug, SiteSettings, Trip
from app.schemas.public import DEFAULT_LIVE_WEATHER, resolve_live_weather
from tests.test_promo_codes import _auth_headers
from tests.trail_details import TRAIL_DETAILS

TRIP = {
    "slug": "weather-trek",
    "title": "Weather Trek",
    "locationSummary": "Sankri, Uttarakhand",
    "durationLabel": "5D/4N",
    "basePriceInr": 4999,
    "coverImageUrl": "https://example.com/cover.jpg",
    "coverImageAlt": "Cover",
    **TRAIL_DETAILS,
}

FORECAST: dict[str, Any] = {
    "current": {"temperature_2m": -3.4, "weather_code": 71, "wind_speed_10m": 12.5},
    "daily": {
        "time": ["2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"],
        "weather_code": [71, 3, 0, 0, None],
        "temperature_2m_max": [2.0, 4.5, 6.1, 5.0, 4.0],
        "temperature_2m_min": [-8.0, -6.5, -5.0, -7.2, -6.0],
        "precipitation_probability_max": [80, 20, 0, 5, 10],
    },
}


@pytest.fixture(autouse=True)
def _fresh_cache() -> Iterator[None]:
    open_meteo.clear_forecast_cache()
    yield
    open_meteo.clear_forecast_cache()


def _fake_forecast(
    monkeypatch: pytest.MonkeyPatch, result: dict[str, Any] | Exception
) -> list[tuple[float, float]]:
    calls: list[tuple[float, float]] = []

    async def fake(latitude: float, longitude: float) -> dict[str, Any]:
        calls.append((latitude, longitude))
        if isinstance(result, Exception):
            raise result
        return result

    monkeypatch.setattr(open_meteo, "request_forecast", fake)
    return calls


async def _setup(
    client: AsyncClient, db_session: AsyncSession, live_weather: Any = None, **trip: Any
) -> dict[str, str]:
    db_session.add(
        SiteSettings(
            site_title="Raw Escape", tagline="", footer_summary="", live_weather=live_weather
        )
    )
    await db_session.commit()
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    res = await client.post("/api/admin/trips", json={**TRIP, **trip}, headers=headers)
    assert res.status_code == 201, res.text
    return headers


@pytest.mark.asyncio
async def test_trip_detail_shows_trail_status_and_weather_location(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _setup(
        client,
        db_session,
        latitude=31.08,
        longitude=78.18,
        trailCondition="SNOW_COVERED",
        trailStatusNote="  Microspikes   needed. ",
    )
    detail = (await client.get("/api/public/trips/weather-trek")).json()
    assert detail["trailCondition"] == "SNOW_COVERED"
    assert detail["trailStatusNote"] == "Microspikes needed."
    assert detail["hasWeatherLocation"] is True
    assert "latitude" not in detail

    labels = (await client.get("/api/public/settings")).json()["liveWeather"]["conditionLabels"]
    assert labels["SNOW_COVERED"] == "Snow on the trail"


@pytest.mark.asyncio
async def test_forecast_is_returned_and_cached(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = _fake_forecast(monkeypatch, FORECAST)
    await _setup(client, db_session, latitude=31.0812, longitude=78.1849)

    first = (await client.get("/api/public/trips/weather-trek/weather")).json()
    assert first["available"] is True
    assert first["current"] == {"temperatureC": -3.4, "weatherCode": 71, "windKph": 12.5}
    # The day with a missing code is skipped.
    assert [d["date"] for d in first["daily"]] == [
        "2026-12-10",
        "2026-12-11",
        "2026-12-12",
        "2026-12-13",
    ]
    assert first["daily"][0] == {
        "date": "2026-12-10",
        "weatherCode": 71,
        "maxC": 2.0,
        "minC": -8.0,
        "precipitationChance": 80,
    }

    second = (await client.get("/api/public/trips/weather-trek/weather")).json()
    assert second == first
    # One upstream call, with coordinates rounded so nearby trips share the cache.
    assert calls == [(31.08, 78.18)]


@pytest.mark.asyncio
async def test_failures_fall_back_to_unavailable_and_are_not_retried_at_once(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = _fake_forecast(monkeypatch, httpx.ConnectError("offline"))
    await _setup(client, db_session, latitude=31.08, longitude=78.18)

    for _ in range(2):
        res = await client.get("/api/public/trips/weather-trek/weather")
        assert res.status_code == 200
        assert res.json() == {"available": False, "current": None, "daily": [], "fetchedAt": None}
    assert len(calls) == 1


@pytest.mark.asyncio
async def test_malformed_payload_is_unavailable(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    _fake_forecast(monkeypatch, {"unexpected": True})
    await _setup(client, db_session, latitude=31.08, longitude=78.18)
    res = await client.get("/api/public/trips/weather-trek/weather")
    assert res.json()["available"] is False


@pytest.mark.asyncio
async def test_no_upstream_call_when_disabled_or_without_coordinates(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = _fake_forecast(monkeypatch, FORECAST)
    await _setup(
        client,
        db_session,
        live_weather={**DEFAULT_LIVE_WEATHER, "enabled": False},
        latitude=31.08,
        longitude=78.18,
    )
    assert (await client.get("/api/public/trips/weather-trek/weather")).json()["available"] is False

    # Trips published before the location became required may still lack one.
    db_session.add(
        Trip(
            slug="no-location",
            title="No Location",
            location_summary="Coorg",
            duration_label="2D/1N",
            base_price_inr=2999,
            cover_image_url="https://example.com/cover.jpg",
            cover_image_alt="Cover",
        )
    )
    await db_session.commit()
    assert (await client.get("/api/public/trips/no-location/weather")).json()["available"] is False
    assert calls == []

    assert (await client.get("/api/public/trips/missing/weather")).status_code == 404


@pytest.mark.asyncio
async def test_admin_validates_location_and_trail_condition(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _setup(client, db_session, latitude=31.08, longitude=78.18)
    bad_creates = (
        {"latitude": 31.08, "longitude": None},
        {"latitude": 91, "longitude": 78.18},
        {"latitude": 31.08, "longitude": 181},
        {"trailCondition": "MUDDY"},
        {"trailStatusNote": "x" * 201},
    )
    for index, bad in enumerate(bad_creates):
        payload = {**TRIP, "slug": f"bad-{index}", **bad}
        res = await client.post("/api/admin/trips", json=payload, headers=headers)
        assert res.status_code == 422, bad

    trips = (await client.get("/api/admin/trips", headers=headers)).json()
    trip_id = next(t["id"] for t in trips if t["slug"] == "weather-trek")
    url = f"/api/admin/trips/{trip_id}"

    # Clearing only one coordinate would leave half a location.
    res = await client.patch(url, json={"latitude": None}, headers=headers)
    assert res.status_code == 409

    res = await client.patch(
        url,
        json={
            "isPublished": False,
            "latitude": None,
            "longitude": None,
            "trailCondition": "CLEAR",
        },
        headers=headers,
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert (body["latitude"], body["longitude"], body["trailCondition"]) == (None, None, "CLEAR")

    cleared = {"trailCondition": None, "trailStatusNote": " "}
    res = await client.patch(url, json=cleared, headers=headers)
    assert res.json()["trailCondition"] is None
    assert res.json()["trailStatusNote"] is None


@pytest.mark.asyncio
async def test_admin_edits_weather_card_text(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    config = {
        "enabled": False,
        "heading": "  Mountain   weather ",
        "currentLabel": "Now",
        "forecastLabel": "Next days",
        "trailLabel": "Trail",
        "unavailableMessage": "Not available.",
        "conditionLabels": {
            "CLEAR": "Clear",
            "SNOW_COVERED": "Snow",
            "MONSOON_LUSH": "Lush",
            "PERMIT_LIMITED": "Permits",
        },
    }
    res = await client.put(
        "/api/admin/settings",
        json={"siteTitle": "Raw Escape", "liveWeather": config},
        headers=headers,
    )
    assert res.status_code == 200, res.text
    assert res.json()["liveWeather"] == {**config, "heading": "Mountain weather"}

    for bad in (
        {**config, "heading": " "},
        {**config, "conditionLabels": {**config["conditionLabels"], "CLEAR": ""}},
        {**config, "conditionLabels": {"CLEAR": "Clear"}},
    ):
        res = await client.put(
            "/api/admin/settings",
            json={"siteTitle": "Raw Escape", "liveWeather": bad},
            headers=headers,
        )
        assert res.status_code == 422, bad


def test_invalid_stored_settings_fall_back_to_defaults() -> None:
    assert resolve_live_weather(None).enabled is True
    assert resolve_live_weather({"enabled": False}).heading == DEFAULT_LIVE_WEATHER["heading"]


@pytest.mark.asyncio
async def test_forecast_is_shared_across_workers_through_the_database(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    from datetime import UTC, datetime, timedelta

    from app.models import WeatherForecastCache

    calls = _fake_forecast(monkeypatch, FORECAST)
    await _setup(client, db_session, latitude=31.0812, longitude=78.1849)
    url = "/api/public/trips/weather-trek/weather"
    first = (await client.get(url)).json()

    # A second worker has an empty memory cache but finds the stored forecast.
    open_meteo.clear_forecast_cache()
    assert (await client.get(url)).json() == first
    assert calls == [(31.08, 78.18)]

    # Once the stored copy expires, the next worker fetches and refreshes it.
    db_session.expire_all()
    row = await db_session.get(WeatherForecastCache, (31.08, 78.18))
    assert row is not None
    row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
    await db_session.commit()
    open_meteo.clear_forecast_cache()
    assert (await client.get(url)).json()["available"] is True
    assert len(calls) == 2
    db_session.expire_all()
    row = await db_session.get(WeatherForecastCache, (31.08, 78.18))
    assert row is not None and row.expires_at.replace(tzinfo=UTC) > datetime.now(UTC)
