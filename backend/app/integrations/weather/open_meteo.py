"""Fetch a short base-camp forecast from Open-Meteo, cached in memory per location."""

import asyncio
import logging
import time
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any

import httpx

from app.core.config import get_settings

logger = logging.getLogger(__name__)

FORECAST_DAYS = 5


@dataclass(frozen=True)
class Forecast:
    current: dict[str, Any] | None
    daily: list[dict[str, Any]]
    fetched_at: datetime


# (rounded lat, rounded lon) -> (monotonic expiry, forecast or None for a recent failure)
_cache: dict[tuple[float, float], tuple[float, Forecast | None]] = {}
_locks: dict[tuple[float, float], asyncio.Lock] = {}


def clear_forecast_cache() -> None:
    _cache.clear()
    _locks.clear()


def _parse(payload: dict[str, Any]) -> Forecast:
    current_raw = payload.get("current") or {}
    current = None
    temperature = current_raw.get("temperature_2m")
    if temperature is not None and current_raw.get("weather_code") is not None:
        current = {
            "temperature_c": float(temperature),
            "weather_code": int(current_raw["weather_code"]),
            "wind_kph": (
                float(current_raw["wind_speed_10m"])
                if current_raw.get("wind_speed_10m") is not None
                else None
            ),
        }
    daily_raw = payload.get("daily") or {}
    days: list[dict[str, Any]] = []
    rain = daily_raw.get("precipitation_probability_max") or []
    for index, day in enumerate(daily_raw.get("time") or []):
        try:
            code = daily_raw["weather_code"][index]
            high = daily_raw["temperature_2m_max"][index]
            low = daily_raw["temperature_2m_min"][index]
        except (KeyError, IndexError):
            break
        if code is None or high is None or low is None:
            continue
        chance = rain[index] if index < len(rain) else None
        days.append(
            {
                "date": date.fromisoformat(day),
                "weather_code": int(code),
                "max_c": float(high),
                "min_c": float(low),
                "precipitation_chance": int(chance) if chance is not None else None,
            }
        )
    return Forecast(current=current, daily=days[:FORECAST_DAYS], fetched_at=datetime.now(UTC))


async def request_forecast(latitude: float, longitude: float) -> dict[str, Any]:
    """Call the Open-Meteo forecast API; raises on any HTTP or network error."""
    settings = get_settings()
    params = {
        "latitude": latitude,
        "longitude": longitude,
        "current": "temperature_2m,weather_code,wind_speed_10m",
        "daily": "weather_code,temperature_2m_max,temperature_2m_min,"
        "precipitation_probability_max",
        "timezone": "auto",
        "forecast_days": FORECAST_DAYS,
    }
    async with httpx.AsyncClient(timeout=settings.weather_timeout_seconds) as client:
        response = await client.get(settings.open_meteo_forecast_url, params=params)
        response.raise_for_status()
        return response.json()


async def get_forecast(latitude: float, longitude: float) -> Forecast | None:
    """Cached forecast for a location, or None when Open-Meteo cannot be reached."""
    settings = get_settings()
    key = (round(latitude, 2), round(longitude, 2))
    cached = _cache.get(key)
    if cached and cached[0] > time.monotonic():
        return cached[1]

    lock = _locks.setdefault(key, asyncio.Lock())
    async with lock:
        cached = _cache.get(key)
        if cached and cached[0] > time.monotonic():
            return cached[1]
        try:
            forecast: Forecast | None = _parse(await request_forecast(*key))
            if forecast.current is None and not forecast.daily:
                forecast = None
        except Exception:  # noqa: BLE001 - any failure falls back to "unavailable"
            logger.warning("Open-Meteo forecast unavailable for %s", key, exc_info=True)
            forecast = None
        ttl = settings.weather_cache_seconds if forecast else settings.weather_failure_cache_seconds
        _cache[key] = (time.monotonic() + ttl, forecast)
        return forecast
