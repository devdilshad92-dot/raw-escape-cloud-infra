"""Trail conditions on trips and the cached MET Norway base-camp forecast."""

import logging
from collections.abc import Iterator
from datetime import UTC, datetime, time, timedelta
from email.utils import format_datetime
from typing import Any

import httpx
import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import BUSINESS_TZ, today_ist
from app.core.config import get_settings
from app.integrations.weather import met_norway
from app.models import AdminRoleSlug, SiteSettings, Trip, WeatherForecastCache
from app.schemas.public import DEFAULT_LIVE_WEATHER, resolve_live_weather
from tests.test_promo_codes import _auth_headers
from tests.test_rbac_team import _make_admin
from tests.trail_details import TRAIL_DETAILS

FRONTEND_WMO_CODES = frozenset(
    {0, 1, 2, 3, 45, 51, 61, 63, 65, 66, 67, 71, 73, 75, 80, 81, 82, 85, 86, 95}
)

TRIP = {
    "slug": "weather-trek",
    "title": "Weather Trek",
    "locationSummary": "Alpha Valley",
    "durationLabel": "5D/4N",
    "basePriceInr": 4999,
    "coverImageUrl": "https://example.com/cover.jpg",
    "coverImageAlt": "Cover",
    **TRAIL_DETAILS,
}


def _patch_settings(monkeypatch: pytest.MonkeyPatch, **updates: Any) -> None:
    patched = get_settings().model_copy(update=updates)
    monkeypatch.setattr(met_norway, "get_settings", lambda: patched)


def _ts_entry(
    when: datetime,
    *,
    temp: float,
    wind_ms: float = 3.5,
    symbol_1h: str | None = "partlycloudy_day",
    rain_1h: float | None = 0.0,
    symbol_6h: str | None = None,
    rain_6h: float | None = None,
    max_6h: float | None = None,
    min_6h: float | None = None,
) -> dict[str, Any]:
    data: dict[str, Any] = {
        "instant": {"details": {"air_temperature": temp, "wind_speed": wind_ms}}
    }
    if symbol_1h is not None or rain_1h is not None:
        block_1: dict[str, Any] = {}
        if symbol_1h is not None:
            block_1["summary"] = {"symbol_code": symbol_1h}
        if rain_1h is not None:
            block_1["details"] = {"precipitation_amount": rain_1h}
        data["next_1_hours"] = block_1
    if any(x is not None for x in (symbol_6h, rain_6h, max_6h, min_6h)):
        block_6: dict[str, Any] = {}
        if symbol_6h is not None:
            block_6["summary"] = {"symbol_code": symbol_6h}
        details_6: dict[str, Any] = {}
        if rain_6h is not None:
            details_6["precipitation_amount"] = rain_6h
        if max_6h is not None:
            details_6["air_temperature_max"] = max_6h
        if min_6h is not None:
            details_6["air_temperature_min"] = min_6h
        if details_6:
            block_6["details"] = details_6
        data["next_6_hours"] = block_6
    return {"time": when.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"), "data": data}


def _met_payload(
    *,
    now: datetime | None = None,
    updated_at: datetime | None = None,
) -> dict[str, Any]:
    current_utc = (
        (now or datetime.now(UTC)).astimezone(UTC).replace(minute=0, second=0, microsecond=0)
    )
    today = today_ist()
    entries = [
        _ts_entry(current_utc, temp=-3.4, wind_ms=3.5, symbol_1h="lightsnow_day", rain_1h=0.5),
    ]
    for offset in range(5):
        day = today + timedelta(days=offset)
        morning = datetime.combine(day, time(8, 0), tzinfo=BUSINESS_TZ)
        afternoon = datetime.combine(day, time(14, 0), tzinfo=BUSINESS_TZ)
        entries.append(
            _ts_entry(
                morning,
                temp=-8.0 + offset,
                wind_ms=2.0,
                symbol_1h="lightsnow_day" if offset == 0 else "clearsky_day",
                rain_1h=1.2 if offset == 0 else 0.0,
                symbol_6h="cloudy",
                rain_6h=9.9 if offset == 0 else None,
            )
        )
        entries.append(
            _ts_entry(
                afternoon,
                temp=2.0 + offset,
                wind_ms=3.0,
                symbol_1h=None,
                rain_1h=None,
                symbol_6h="fair_day" if offset > 0 else "snow_day",
                rain_6h=0.8 if offset == 0 else 0.0,
                max_6h=4.0 + offset,
                min_6h=-9.0 + offset,
            )
        )
    meta_time = (updated_at or current_utc).astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    return {"properties": {"meta": {"updated_at": meta_time}, "timeseries": entries}}


@pytest.fixture(autouse=True)
def _fresh_cache(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    met_norway.clear_forecast_cache()
    _patch_settings(monkeypatch, weather_contact="ops@example.org", weather_cache_seconds=10800)
    yield
    met_norway.clear_forecast_cache()


def _fake_forecast(
    monkeypatch: pytest.MonkeyPatch,
    result: dict[str, Any] | met_norway.FetchResult | Exception,
) -> list[dict[str, Any]]:
    calls: list[dict[str, Any]] = []

    async def fake(
        latitude: float,
        longitude: float,
        *,
        elevation_m: int | None = None,
        if_modified_since: str | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> met_norway.FetchResult:
        del transport
        calls.append(
            {
                "latitude": latitude,
                "longitude": longitude,
                "elevation_m": elevation_m,
                "if_modified_since": if_modified_since,
            }
        )
        if isinstance(result, Exception):
            raise result
        if isinstance(result, met_norway.FetchResult):
            return result
        return met_norway.FetchResult(
            status="ok",
            payload=result,
            expires_at=datetime.now(UTC) + timedelta(seconds=10800),
            last_modified="Sat, 19 Dec 2026 10:00:00 GMT",
        )

    monkeypatch.setattr(met_norway, "request_forecast", fake)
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
    updated = datetime.now(UTC).replace(minute=0, second=0, microsecond=0)
    calls = _fake_forecast(monkeypatch, _met_payload(updated_at=updated))
    await _setup(client, db_session, latitude=31.08124, longitude=78.18486)

    first = (await client.get("/api/public/trips/weather-trek/weather")).json()
    assert first["available"] is True
    assert first["current"] == {"temperatureC": -3.4, "weatherCode": 71, "windKph": 12.6}
    assert first["sourceName"] == "MET Norway"
    assert first["sourceUrl"] == "https://api.met.no/"
    assert first["licenseName"] == "CC BY 4.0"
    assert first["licenseUrl"] == "https://creativecommons.org/licenses/by/4.0/"
    assert first["updatedAt"] is not None
    assert len(first["daily"]) == 5
    assert first["daily"][0]["precipitationChance"] is None
    assert first["daily"][0]["precipitationMm"] is not None

    second = (await client.get("/api/public/trips/weather-trek/weather")).json()
    assert second == first
    assert len(calls) == 1
    assert calls[0]["latitude"] == 31.081
    assert calls[0]["longitude"] == 78.185


@pytest.mark.asyncio
async def test_mock_transport_headers_rounding_altitude_304_and_expires(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_settings(monkeypatch, weather_contact="ops@example.org", weather_cache_seconds=10800)
    seen: list[httpx.Request] = []
    future_expires = datetime.now(UTC) + timedelta(hours=6)

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.headers.get("If-Modified-Since") == "Sat, 19 Dec 2026 09:00:00 GMT":
            return httpx.Response(
                304,
                headers={"Expires": format_datetime(future_expires, usegmt=True)},
            )
        return httpx.Response(
            200,
            json=_met_payload(),
            headers={
                "Last-Modified": "Sat, 19 Dec 2026 09:00:00 GMT",
                "Expires": "Sat, 19 Dec 2026 09:01:00 GMT",
            },
        )

    transport = httpx.MockTransport(handler)
    first = await met_norway.request_forecast(
        31.08124,
        78.18486,
        elevation_m=2450,
        transport=transport,
    )
    assert first.status == "ok"
    assert first.last_modified == "Sat, 19 Dec 2026 09:00:00 GMT"
    # Past/short Expires is clamped up to at least 3 hours from now.
    assert (first.expires_at - datetime.now(UTC)).total_seconds() >= 10700

    req1 = seen[0]
    assert req1.headers["User-Agent"] == "raw-escape-api/1.0 ops@example.org"
    assert req1.url.params["lat"] == "31.081"
    assert req1.url.params["lon"] == "78.185"
    assert req1.url.params["altitude"] == "2450"
    assert "If-Modified-Since" not in req1.headers

    second = await met_norway.request_forecast(
        31.08124,
        78.18486,
        elevation_m=2450,
        if_modified_since=first.last_modified,
        transport=transport,
    )
    assert second.status == "not_modified"
    assert seen[1].headers["If-Modified-Since"] == "Sat, 19 Dec 2026 09:00:00 GMT"
    assert (second.expires_at - datetime.now(UTC)).total_seconds() >= 5 * 3600


@pytest.mark.asyncio
async def test_no_request_without_contact_logs_once(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    _patch_settings(monkeypatch, weather_contact="", public_site_url="http://localhost:3000")
    calls = _fake_forecast(monkeypatch, _met_payload())
    with caplog.at_level(logging.INFO, logger=met_norway.logger.name):
        assert await met_norway.get_forecast(31.08, 78.18) is None
        assert await met_norway.get_forecast(31.08, 78.18) is None
    assert calls == []
    messages = [r.message for r in caplog.records if "MET Norway weather disabled" in r.message]
    assert len(messages) == 1


def test_contact_falls_back_to_https_public_site_url_not_localhost(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_settings(monkeypatch, weather_contact="", public_site_url="https://example.org")
    assert met_norway.resolve_contact() == "https://example.org"

    _patch_settings(monkeypatch, weather_contact="", public_site_url="https://localhost:3000")
    assert met_norway.resolve_contact() is None

    _patch_settings(monkeypatch, weather_contact="", public_site_url="http://example.org")
    assert met_norway.resolve_contact() is None


def test_daily_grouping_utc_ist_midnight_no_double_rain_and_6h_parts() -> None:
    today = today_ist()
    tomorrow = today + timedelta(days=1)
    day_two = today + timedelta(days=2)
    yesterday = today - timedelta(days=1)
    now_utc = datetime.combine(today, time(12, 0), tzinfo=BUSINESS_TZ).astimezone(UTC)

    payload = {
        "properties": {
            "meta": {"updated_at": now_utc.isoformat()},
            "timeseries": [
                # Past day should never appear.
                _ts_entry(
                    datetime.combine(yesterday, time(10, 0), tzinfo=BUSINESS_TZ),
                    temp=10.0,
                    symbol_1h="clearsky_day",
                ),
                _ts_entry(
                    datetime.combine(yesterday, time(14, 0), tzinfo=BUSINESS_TZ),
                    temp=15.0,
                    symbol_1h="clearsky_day",
                ),
                # Day 0: 17:30 UTC == 23:00 IST (same day)
                _ts_entry(
                    datetime.combine(today, time(10, 0), tzinfo=BUSINESS_TZ),
                    temp=12.0,
                    symbol_1h="partlycloudy_day",
                    rain_1h=1.2,
                    rain_6h=9.9,
                ),
                _ts_entry(
                    datetime.combine(today, time(23, 0), tzinfo=BUSINESS_TZ),
                    temp=8.0,
                    symbol_1h=None,
                    rain_1h=None,
                    symbol_6h="heavyrainandthunder",
                    rain_6h=2.3,
                ),
                # Day 1: 19:00 UTC of today == 00:30 IST of tomorrow!
                _ts_entry(
                    datetime.combine(tomorrow, time(0, 30), tzinfo=BUSINESS_TZ),
                    temp=5.0,
                    symbol_1h="rain_night",
                    rain_1h=0.5,
                ),
                _ts_entry(
                    datetime.combine(tomorrow, time(12, 0), tzinfo=BUSINESS_TZ),
                    temp=14.0,
                    symbol_1h="fair_day",
                    rain_1h=0.0,
                    max_6h=18.5,
                    min_6h=3.5,
                ),
                # Day 2 has only 1 temperature sample -> skipped.
                _ts_entry(
                    datetime.combine(day_two, time(10, 0), tzinfo=BUSINESS_TZ),
                    temp=11.0,
                    symbol_1h="clearsky_day",
                ),
            ],
        }
    }
    parsed = met_norway.parse_forecast(payload, timezone_name=BUSINESS_TZ.key, now=now_utc)
    assert [d["date"] for d in parsed.daily] == [today, tomorrow]
    # Day 0 rain: 1.2 (next_1_hours, ignoring next_6_hours 9.9) + 2.3 (next_6_hours only) = 3.5.
    assert parsed.daily[0]["precipitation_mm"] == 3.5
    # Daytime symbol (partlycloudy=2) wins over nighttime thunder (95).
    assert parsed.daily[0]["weather_code"] == 2
    assert parsed.daily[1]["max_c"] == 18.5
    assert parsed.daily[1]["min_c"] == 3.5
    assert parsed.daily[1]["precipitation_mm"] == 0.5


def test_all_41_symbols_map_to_known_wmo_codes() -> None:
    assert len(met_norway.MET_SYMBOL_TO_WMO) == 41
    assert set(met_norway.MET_SYMBOL_TO_WMO.values()).issubset(FRONTEND_WMO_CODES)
    assert met_norway.map_symbol_code("lightssleetshowersandthunder_day") == 95
    assert met_norway.map_symbol_code("lightssnowshowersandthunder_night") == 95
    assert met_norway.map_symbol_code("clearsky_polartwilight") == 0
    assert met_norway.map_symbol_code("unknown_symbol_day") is None


@pytest.mark.asyncio
async def test_failures_fall_back_to_unavailable_and_are_not_retried_at_once(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = _fake_forecast(monkeypatch, httpx.ConnectError("offline"))
    await _setup(client, db_session, latitude=31.08, longitude=78.18)

    for _ in range(2):
        res = await client.get("/api/public/trips/weather-trek/weather")
        assert res.status_code == 200
        body = res.json()
        assert body["available"] is False
        assert body["sourceName"] is None
        assert body["sourceUrl"] is None
        assert body["licenseName"] is None
        assert body["licenseUrl"] is None
        assert body["locationName"] is None
        assert body["locationElevationM"] is None
    assert len(calls) == 1


@pytest.mark.asyncio
async def test_stale_fallback_within_24h_and_unavailable_after_24h(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    await _setup(client, db_session, latitude=31.08, longitude=78.18)
    _fake_forecast(monkeypatch, _met_payload())
    url = "/api/public/trips/weather-trek/weather"
    assert (await client.get(url)).json()["available"] is True

    key = met_norway.make_cache_key(31.08, 78.18, None, BUSINESS_TZ.key)
    row = await db_session.get(WeatherForecastCache, key)
    assert row is not None
    row.fetched_at = datetime.now(UTC) - timedelta(hours=23)
    row.expires_at = datetime.now(UTC) - timedelta(hours=1)
    await db_session.commit()

    met_norway.clear_forecast_cache()
    _fake_forecast(monkeypatch, httpx.ConnectError("upstream down"))
    assert (await client.get(url)).json()["available"] is True

    row = await db_session.get(WeatherForecastCache, key)
    assert row is not None
    row.fetched_at = datetime.now(UTC) - timedelta(hours=25)
    row.expires_at = datetime.now(UTC) - timedelta(hours=1)
    await db_session.commit()

    met_norway.clear_forecast_cache()
    assert (await client.get(url)).json()["available"] is False


@pytest.mark.asyncio
async def test_malformed_and_nan_payloads_are_unavailable(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    await _setup(client, db_session, latitude=31.08, longitude=78.18)
    for bad in (
        {"unexpected": True},
        {"properties": {"timeseries": "nope"}},
        {
            "properties": {
                "timeseries": [
                    _ts_entry(datetime.now(UTC), temp=float("nan"), symbol_1h="clearsky_day")
                ]
            }
        },
    ):
        met_norway.clear_forecast_cache()
        _fake_forecast(monkeypatch, bad)
        res = await client.get("/api/public/trips/weather-trek/weather")
        assert res.status_code == 200
        assert res.json()["available"] is False


@pytest.mark.asyncio
async def test_no_upstream_call_when_disabled_or_without_coordinates(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = _fake_forecast(monkeypatch, _met_payload())
    await _setup(
        client,
        db_session,
        live_weather={**DEFAULT_LIVE_WEATHER, "enabled": False},
        latitude=31.08,
        longitude=78.18,
    )
    assert (await client.get("/api/public/trips/weather-trek/weather")).json()["available"] is False

    db_session.add(
        Trip(
            slug="no-location",
            title="No Location",
            location_summary="Beta Town",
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
async def test_forecast_is_shared_across_workers_and_304_keeps_stored(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = _fake_forecast(monkeypatch, _met_payload())
    await _setup(client, db_session, latitude=31.0812, longitude=78.1849)
    url = "/api/public/trips/weather-trek/weather"
    first = (await client.get(url)).json()

    met_norway.clear_forecast_cache()
    assert (await client.get(url)).json() == first
    assert len(calls) == 1

    key = met_norway.make_cache_key(31.0812, 78.1849, None, BUSINESS_TZ.key)
    db_session.expire_all()
    row = await db_session.get(WeatherForecastCache, key)
    assert row is not None
    row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
    await db_session.commit()

    new_expiry = datetime.now(UTC) + timedelta(hours=5)
    calls_304 = _fake_forecast(
        monkeypatch,
        met_norway.FetchResult(
            status="not_modified",
            payload=None,
            expires_at=new_expiry,
            last_modified="Sat, 19 Dec 2026 10:00:00 GMT",
        ),
    )
    met_norway.clear_forecast_cache()
    refreshed = (await client.get(url)).json()
    assert refreshed["available"] is True
    assert calls_304[0]["if_modified_since"] == "Sat, 19 Dec 2026 10:00:00 GMT"
    db_session.expire_all()
    row = await db_session.get(WeatherForecastCache, key)
    assert row is not None and row.expires_at.replace(tzinfo=UTC) > datetime.now(UTC)


@pytest.mark.asyncio
async def test_weather_place_public_name_and_elevation_rules(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    _, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    private_place = (
        await client.post(
            "/api/admin/locations",
            headers=super_headers,
            json={
                "name": "Secret Ridge Camp",
                "types": ["BASE_CAMP"],
                "latitude": 31.082,
                "longitude": 78.182,
                "elevationM": 2100,
                "source": "Internal note",
                "isPublic": False,
            },
        )
    ).json()
    public_place = (
        await client.post(
            "/api/admin/locations",
            headers=super_headers,
            json={
                "name": "Open Summit Camp",
                "types": ["BASE_CAMP"],
                "latitude": 31.082,
                "longitude": 78.182,
                "elevationM": 2200,
                "source": "Public survey",
                "isPublic": True,
                "confirmDuplicate": True,
            },
        )
    ).json()
    assert (
        await client.post(
            f"/api/admin/locations/{public_place['id']}/verify", headers=super_headers
        )
    ).status_code == 200

    calls = _fake_forecast(monkeypatch, _met_payload())
    headers = await _setup(
        client,
        db_session,
        latitude=31.08,
        longitude=78.18,
        weatherLocationId=private_place["id"],
    )
    body = (await client.get("/api/public/trips/weather-trek/weather")).json()
    assert body["available"] is True
    assert body["locationName"] is None
    assert body["locationElevationM"] is None
    assert calls[0]["elevation_m"] == 2100

    # Custom label is public even when the linked place is private.
    trips = (await client.get("/api/admin/trips", headers=headers)).json()
    trip_id = next(t["id"] for t in trips if t["slug"] == "weather-trek")
    assert (
        await client.patch(
            f"/api/admin/trips/{trip_id}",
            headers=headers,
            json={"weatherLocationLabel": "High Camp"},
        )
    ).status_code == 200
    body_labeled = (await client.get("/api/public/trips/weather-trek/weather")).json()
    assert body_labeled["locationName"] == "High Camp"
    assert body_labeled["locationElevationM"] is None

    # Public verified active place reveals name and elevation.
    assert (
        await client.patch(
            f"/api/admin/trips/{trip_id}",
            headers=headers,
            json={"weatherLocationId": public_place["id"], "weatherLocationLabel": None},
        )
    ).status_code == 200
    met_norway.clear_forecast_cache()
    body_pub = (await client.get("/api/public/trips/weather-trek/weather")).json()
    assert body_pub["locationName"] == "Open Summit Camp"
    assert body_pub["locationElevationM"] == 2200
    assert "weatherLocationId" not in body_pub
    assert "latitude" not in body_pub


@pytest.mark.asyncio
async def test_admin_weather_preview_permissions_and_validation(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_session.add(
        SiteSettings(
            site_title="Raw Escape",
            live_weather={**DEFAULT_LIVE_WEATHER, "enabled": False},
        )
    )
    await db_session.commit()
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, content = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, leader = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    _fake_forecast(monkeypatch, _met_payload())

    url = "/api/admin/weather/preview"
    params = {"latitude": 31.08, "longitude": 78.18, "elevationM": 2300}
    for allowed in (ops, content):
        res = await client.get(url, headers=allowed, params=params)
        assert res.status_code == 200
        assert res.json()["available"] is True
        assert res.json()["locationElevationM"] == 2300

    for denied in (finance, leader):
        assert (await client.get(url, headers=denied, params=params)).status_code == 403

    for bad in (
        {"latitude": 91, "longitude": 78.18},
        {"latitude": 31.08, "longitude": 181},
        {"latitude": 31.08, "longitude": 78.18, "timezone": "Mars/Olympus"},
    ):
        assert (await client.get(url, headers=ops, params=bad)).status_code == 422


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
async def test_admin_edits_weather_card_text(client: AsyncClient, db_session: AsyncSession) -> None:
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
