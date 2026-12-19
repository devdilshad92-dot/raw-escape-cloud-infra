"""Trek-page base-camp weather and admin preview, backed by a cached MET Norway forecast."""

import logging
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from typing import Any
from zoneinfo import available_timezones

from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import BUSINESS_TZ
from app.core.exceptions import NotFoundError
from app.integrations.weather import met_norway
from app.models import Location, LocationStatus, SiteSettings, Trip, WeatherForecastCache
from app.models.trip import publicly_listed
from app.schemas.public import TripWeatherSchema, resolve_live_weather

logger = logging.getLogger(__name__)

UNAVAILABLE = TripWeatherSchema(available=False)
STALE_FALLBACK_MAX_AGE = timedelta(hours=24)
WEATHER_COORDINATE_MATCH_DEG = 0.01
_AVAILABLE_TIMEZONES: frozenset[str] = frozenset(available_timezones())


def _jsonable_days(daily: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            **day,
            "date": day["date"].isoformat()
            if isinstance(day.get("date"), date)
            else day.get("date"),
        }
        for day in daily
    ]


def _as_utc(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _row_to_forecast(row: WeatherForecastCache) -> met_norway.Forecast:
    return met_norway.Forecast(
        current=row.current,
        daily=list(row.daily or []),
        fetched_at=_as_utc(row.fetched_at),
        expires_at=_as_utc(row.expires_at),
        source_updated_at=_as_utc(row.source_updated_at) if row.source_updated_at else None,
        last_modified=row.last_modified,
    )


def _to_weather_schema(
    forecast: met_norway.Forecast,
    *,
    timezone_name: str,
    location_name: str | None = None,
    location_elevation_m: int | None = None,
    now: datetime | None = None,
) -> TripWeatherSchema | None:
    current = met_norway.select_current(forecast.current, now=now)
    daily = met_norway.filter_daily(forecast.daily, timezone_name=timezone_name, now=now)
    if current is None and not daily:
        return None
    return TripWeatherSchema.model_validate(
        {
            "available": True,
            "current": current,
            "daily": daily,
            "fetched_at": forecast.fetched_at,
            "updated_at": forecast.source_updated_at,
            "location_name": location_name,
            "location_elevation_m": location_elevation_m,
            "source_name": met_norway.SOURCE_NAME,
            "source_url": met_norway.SOURCE_URL,
            "license_name": met_norway.LICENSE_NAME,
            "license_url": met_norway.LICENSE_URL,
        }
    )


def _stale_if_usable(row: WeatherForecastCache | None, now: datetime) -> met_norway.Forecast | None:
    if row is None:
        return None
    fetched_at = _as_utc(row.fetched_at)
    if now - fetched_at >= STALE_FALLBACK_MAX_AGE:
        return None
    return _row_to_forecast(row)


async def _shared_forecast(
    db: AsyncSession,
    latitude: float,
    longitude: float,
    *,
    elevation_m: int | None = None,
    timezone_name: str = BUSINESS_TZ.key,
) -> met_norway.Forecast | None:
    """Forecast from the cross-worker DB cache, fetching or serving stale copy on failure."""
    key = met_norway.make_cache_key(latitude, longitude, elevation_m, timezone_name)
    now = datetime.now(UTC)
    row: WeatherForecastCache | None = None
    try:
        row = await db.get(WeatherForecastCache, key)
    except SQLAlchemyError:
        logger.warning("Weather cache read failed", exc_info=True)

    if row is not None and _as_utc(row.expires_at) > now:
        cached_forecast = _row_to_forecast(row)
        met_norway.store_in_memory(key, cached_forecast)
        return cached_forecast

    result = await met_norway.get_forecast(
        latitude,
        longitude,
        elevation_m=elevation_m,
        timezone_name=timezone_name,
        if_modified_since=row.last_modified if row is not None else None,
        force_refresh=row is not None,
    )
    if isinstance(result, met_norway.NotModified):
        if row is None:
            return None
        # Built before the write: a rollback would expire the row.
        refreshed = _row_to_forecast(row)
        refreshed = replace(
            refreshed,
            expires_at=result.expires_at,
            last_modified=result.last_modified or refreshed.last_modified,
        )
        try:
            async with db.begin_nested():
                row.expires_at = result.expires_at
                if result.last_modified:
                    row.last_modified = result.last_modified
            await db.commit()
        except SQLAlchemyError:
            await db.rollback()
        met_norway.store_in_memory(key, refreshed)
        return refreshed

    if result is None:
        return _stale_if_usable(row, now)

    try:
        async with db.begin_nested():
            if row is None:
                db.add(
                    WeatherForecastCache(
                        cache_key=key,
                        current=result.current,
                        daily=_jsonable_days(result.daily),
                        fetched_at=result.fetched_at,
                        expires_at=result.expires_at,
                        source_updated_at=result.source_updated_at,
                        last_modified=result.last_modified,
                    )
                )
            else:
                row.current = result.current
                row.daily = _jsonable_days(result.daily)
                row.fetched_at = result.fetched_at
                row.expires_at = result.expires_at
                row.source_updated_at = result.source_updated_at
                row.last_modified = result.last_modified
        await db.commit()
    except SQLAlchemyError:
        # Another worker stored the same key first; its row is just as good.
        await db.rollback()
    return result


def _is_public_place(place: Location | None) -> bool:
    return (
        place is not None
        and place.is_public
        and place.status == LocationStatus.VERIFIED.value
        and place.archived_at is None
    )


def _coords_match(place: Location, latitude: float, longitude: float) -> bool:
    if place.latitude is None or place.longitude is None:
        return False
    return (
        abs(place.latitude - latitude) <= WEATHER_COORDINATE_MATCH_DEG
        and abs(place.longitude - longitude) <= WEATHER_COORDINATE_MATCH_DEG
    )


async def get_trip_weather(db: AsyncSession, slug: str) -> TripWeatherSchema:
    trip = await db.scalar(select(Trip).where(Trip.slug == slug, publicly_listed()))
    if trip is None:
        raise NotFoundError(f"Trip '{slug}' was not found.")
    settings = await db.scalar(select(SiteSettings).limit(1))
    config = resolve_live_weather(settings.live_weather if settings else None)
    if not config.enabled or trip.latitude is None or trip.longitude is None:
        return UNAVAILABLE

    place: Location | None = None
    if trip.weather_location_id is not None:
        place = await db.get(Location, trip.weather_location_id)

    public_place = _is_public_place(place)
    label = (trip.weather_location_label or "").strip() or None
    location_name = label or (place.name if public_place and place is not None else None)

    request_elevation: int | None = None
    if (
        place is not None
        and place.elevation_m is not None
        and _coords_match(place, trip.latitude, trip.longitude)
    ):
        request_elevation = place.elevation_m
    public_elevation = request_elevation if public_place else None

    timezone_name = (
        place.timezone
        if place is not None and place.timezone in _AVAILABLE_TIMEZONES
        else BUSINESS_TZ.key
    )

    forecast = await _shared_forecast(
        db,
        trip.latitude,
        trip.longitude,
        elevation_m=request_elevation,
        timezone_name=timezone_name,
    )
    if forecast is None:
        return UNAVAILABLE
    return (
        _to_weather_schema(
            forecast,
            timezone_name=timezone_name,
            location_name=location_name,
            location_elevation_m=public_elevation,
        )
        or UNAVAILABLE
    )


async def preview_weather(
    db: AsyncSession,
    *,
    latitude: float,
    longitude: float,
    elevation_m: int | None = None,
    timezone_name: str | None = None,
) -> TripWeatherSchema:
    """Admin weather preview using the same cached service; ignores the public toggle."""
    tz = timezone_name or BUSINESS_TZ.key
    forecast = await _shared_forecast(
        db,
        latitude,
        longitude,
        elevation_m=elevation_m,
        timezone_name=tz,
    )
    if forecast is None:
        return UNAVAILABLE
    return (
        _to_weather_schema(
            forecast,
            timezone_name=tz,
            location_elevation_m=elevation_m,
        )
        or UNAVAILABLE
    )
