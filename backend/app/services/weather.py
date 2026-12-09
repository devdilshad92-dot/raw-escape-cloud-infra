"""Trek-page base-camp weather, served from a cached Open-Meteo forecast."""

import logging
from datetime import UTC, date, datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import NotFoundError
from app.integrations.weather import open_meteo
from app.models import SiteSettings, Trip, WeatherForecastCache
from app.models.trip import publicly_listed
from app.schemas.public import TripWeatherSchema, resolve_live_weather

logger = logging.getLogger(__name__)

UNAVAILABLE = TripWeatherSchema(available=False)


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


async def _shared_forecast(
    db: AsyncSession, latitude: float, longitude: float
) -> open_meteo.Forecast | None:
    """Forecast from the cross-worker DB cache, fetching (and storing) it when stale.

    Failures are not stored, so they only back off in the fetching worker's memory cache.
    A cache read/write error never breaks the trek page; it just falls back to fetching.
    """
    lat, lon = round(latitude, 2), round(longitude, 2)
    now = datetime.now(UTC)
    row: WeatherForecastCache | None = None
    try:
        row = await db.get(WeatherForecastCache, (lat, lon))
    except SQLAlchemyError:
        logger.warning("Weather cache read failed", exc_info=True)
    if row is not None and _as_utc(row.expires_at) > now:
        return open_meteo.Forecast(
            current=row.current, daily=list(row.daily), fetched_at=_as_utc(row.fetched_at)
        )

    forecast = await open_meteo.get_forecast(lat, lon)
    if forecast is None:
        return None
    expires_at = now + timedelta(seconds=get_settings().weather_cache_seconds)
    try:
        async with db.begin_nested():
            if row is None:
                db.add(
                    WeatherForecastCache(
                        latitude=lat,
                        longitude=lon,
                        current=forecast.current,
                        daily=_jsonable_days(forecast.daily),
                        fetched_at=forecast.fetched_at,
                        expires_at=expires_at,
                    )
                )
            else:
                row.current = forecast.current
                row.daily = _jsonable_days(forecast.daily)
                row.fetched_at = forecast.fetched_at
                row.expires_at = expires_at
        await db.commit()
    except SQLAlchemyError:
        # Another worker stored the same location first; its row is just as good.
        await db.rollback()
    return forecast


async def get_trip_weather(db: AsyncSession, slug: str) -> TripWeatherSchema:
    trip = await db.scalar(select(Trip).where(Trip.slug == slug, publicly_listed()))
    if trip is None:
        raise NotFoundError(f"Trip '{slug}' was not found.")
    settings = await db.scalar(select(SiteSettings).limit(1))
    config = resolve_live_weather(settings.live_weather if settings else None)
    if not config.enabled or trip.latitude is None or trip.longitude is None:
        return UNAVAILABLE

    forecast = await _shared_forecast(db, trip.latitude, trip.longitude)
    if forecast is None:
        return UNAVAILABLE
    return TripWeatherSchema.model_validate(
        {
            "available": True,
            "current": forecast.current,
            "daily": forecast.daily,
            "fetched_at": forecast.fetched_at,
        }
    )
