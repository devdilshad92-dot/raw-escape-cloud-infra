"""Fetch a short base-camp forecast from MET Norway Locationforecast 2.0 complete."""

import asyncio
import logging
import math
import time
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from email.utils import parsedate_to_datetime
from typing import Any, Literal
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import httpx

from app.core.clock import BUSINESS_TZ
from app.core.config import get_settings

logger = logging.getLogger(__name__)

FORECAST_DAYS = 5
MIN_CACHE_SECONDS = 10800
CURRENT_MAX_PAST_SECONDS = 3 * 3600
MAX_CACHED_SAMPLES = 72

SOURCE_NAME = "MET Norway"
SOURCE_URL = "https://api.met.no/"
LICENSE_NAME = "CC BY 4.0"
LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/"

_LOCAL_HOSTNAMES = frozenset({"localhost", "127.0.0.1", "::1"})

# All 41 MET Norway Locationforecast 2.0 base symbol codes (after stripping _day/_night/
# _polartwilight), including the two official misspellings with double "s".
MET_SYMBOL_TO_WMO: dict[str, int] = {
    "clearsky": 0,
    "fair": 1,
    "partlycloudy": 2,
    "cloudy": 3,
    "fog": 45,
    "lightrainshowers": 80,
    "rainshowers": 81,
    "heavyrainshowers": 82,
    "lightrainshowersandthunder": 95,
    "rainshowersandthunder": 95,
    "heavyrainshowersandthunder": 95,
    "lightsleetshowers": 66,
    "sleetshowers": 66,
    "heavysleetshowers": 67,
    "lightssleetshowersandthunder": 95,
    "sleetshowersandthunder": 95,
    "heavysleetshowersandthunder": 95,
    "lightsnowshowers": 85,
    "snowshowers": 85,
    "heavysnowshowers": 86,
    "lightssnowshowersandthunder": 95,
    "snowshowersandthunder": 95,
    "heavysnowshowersandthunder": 95,
    "lightrain": 61,
    "rain": 63,
    "heavyrain": 65,
    "lightrainandthunder": 95,
    "rainandthunder": 95,
    "heavyrainandthunder": 95,
    "lightsleet": 66,
    "sleet": 66,
    "heavysleet": 67,
    "lightsleetandthunder": 95,
    "sleetandthunder": 95,
    "heavysleetandthunder": 95,
    "lightsnow": 71,
    "snow": 73,
    "heavysnow": 75,
    "lightsnowandthunder": 95,
    "snowandthunder": 95,
    "heavysnowandthunder": 95,
}

# Higher rank means more severe weather when summarizing a day.
_WMO_SEVERITY: dict[int, int] = {
    0: 0,
    1: 1,
    2: 2,
    3: 3,
    45: 4,
    51: 5,
    61: 6,
    80: 7,
    63: 8,
    81: 9,
    65: 10,
    82: 11,
    66: 12,
    67: 13,
    71: 14,
    85: 15,
    73: 16,
    75: 17,
    86: 18,
    95: 19,
}


@dataclass(frozen=True)
class FetchResult:
    status: Literal["ok", "not_modified"]
    payload: dict[str, Any] | None
    expires_at: datetime
    last_modified: str | None


@dataclass(frozen=True)
class Forecast:
    current: dict[str, Any] | None
    daily: list[dict[str, Any]]
    fetched_at: datetime
    expires_at: datetime
    source_updated_at: datetime | None = None
    last_modified: str | None = None


@dataclass(frozen=True)
class NotModified:
    expires_at: datetime
    last_modified: str | None


# cache_key -> (monotonic expiry, forecast or None for a recent failure)
_cache: dict[str, tuple[float, Forecast | None]] = {}
_locks: dict[str, asyncio.Lock] = {}
_missing_contact_logged = False


def clear_forecast_cache() -> None:
    global _missing_contact_logged
    _cache.clear()
    _locks.clear()
    _missing_contact_logged = False


def _effective_cache_seconds() -> int:
    return max(get_settings().weather_cache_seconds, MIN_CACHE_SECONDS)


def make_cache_key(
    latitude: float,
    longitude: float,
    elevation_m: int | None = None,
    timezone_name: str = BUSINESS_TZ.key,
) -> str:
    lat = round(latitude, 3)
    lon = round(longitude, 3)
    if lat == 0:
        lat = 0.0
    if lon == 0:
        lon = 0.0
    alt = str(int(elevation_m)) if elevation_m is not None else "none"
    return f"{lat:.3f},{lon:.3f},{alt},{timezone_name}"


def resolve_contact() -> str | None:
    """Return the identifying contact string required by MET Norway, or None if unset."""
    settings = get_settings()
    explicit = settings.weather_contact.strip()
    if explicit:
        return explicit
    site = settings.public_site_url.strip()
    if not site:
        return None
    parts = urlsplit(site)
    hostname = (parts.hostname or "").lower()
    if parts.scheme == "https" and hostname and hostname not in _LOCAL_HOSTNAMES:
        return site
    return None


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _finite_float(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    result = float(value)
    return result if math.isfinite(result) else None


def _parse_iso_utc(raw: object) -> datetime | None:
    if not isinstance(raw, str) or not raw.strip():
        return None
    text = raw.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    return _as_utc(parsed)


def _parse_expires(header_value: str | None, now: datetime) -> datetime:
    min_expiry = now + timedelta(seconds=_effective_cache_seconds())
    if not header_value or not header_value.strip():
        return min_expiry
    try:
        parsed = parsedate_to_datetime(header_value.strip())
    except (TypeError, ValueError, IndexError):
        return min_expiry
    if parsed is None:
        return min_expiry
    return max(_as_utc(parsed), min_expiry)


def map_symbol_code(symbol_code: object) -> int | None:
    """Map a MET Norway symbol code to a WMO weather interpretation code, or None if unknown."""
    if not isinstance(symbol_code, str) or not symbol_code.strip():
        return None
    code = symbol_code.strip()
    for suffix in ("_polartwilight", "_night", "_day"):
        if code.endswith(suffix):
            code = code[: -len(suffix)]
            break
    return MET_SYMBOL_TO_WMO.get(code)


def _entry_symbol_code(data: dict[str, Any]) -> int | None:
    for window_key in ("next_1_hours", "next_6_hours"):
        window = data.get(window_key)
        if not isinstance(window, dict):
            continue
        summary = window.get("summary")
        if not isinstance(summary, dict):
            continue
        mapped = map_symbol_code(summary.get("symbol_code"))
        if mapped is not None:
            return mapped
    return None


def _entry_precip_mm(data: dict[str, Any]) -> float | None:
    next_1 = data.get("next_1_hours")
    if isinstance(next_1, dict):
        details_1 = next_1.get("details")
        if isinstance(details_1, dict):
            amount_1 = _finite_float(details_1.get("precipitation_amount"))
            if amount_1 is not None:
                return amount_1
    next_6 = data.get("next_6_hours")
    if isinstance(next_6, dict):
        details_6 = next_6.get("details")
        if isinstance(details_6, dict):
            amount_6 = _finite_float(details_6.get("precipitation_amount"))
            if amount_6 is not None:
                return amount_6
    return None


def _clean_current_dict(entry: dict[str, Any]) -> dict[str, Any] | None:
    temp = _finite_float(entry.get("temperature_c"))
    code = entry.get("weather_code")
    if temp is None or isinstance(code, bool) or not isinstance(code, int):
        return None
    wind = _finite_float(entry.get("wind_kph"))
    return {
        "temperature_c": temp,
        "weather_code": code,
        "wind_kph": wind,
    }


def select_current(
    raw_current: dict[str, Any] | None, *, now: datetime | None = None
) -> dict[str, Any] | None:
    """Pick the entry closest to `now` (and not in the far past), returning public keys only."""
    if not isinstance(raw_current, dict):
        return None
    current_time = _as_utc(now or datetime.now(UTC))
    cutoff = current_time - timedelta(seconds=CURRENT_MAX_PAST_SECONDS)

    entries = raw_current.get("entries")
    if isinstance(entries, list):
        best_entry: dict[str, Any] | None = None
        best_key: tuple[float, datetime] | None = None
        for item in entries:
            if not isinstance(item, dict):
                continue
            entry_dt = _parse_iso_utc(item.get("time"))
            if entry_dt is None or entry_dt < cutoff:
                continue
            cleaned = _clean_current_dict(item)
            if cleaned is None:
                continue
            sort_key = (abs((entry_dt - current_time).total_seconds()), entry_dt)
            if best_key is None or sort_key < best_key:
                best_key = sort_key
                best_entry = cleaned
        return best_entry

    entry_dt = _parse_iso_utc(raw_current.get("time"))
    if entry_dt is not None and entry_dt < cutoff:
        return None
    return _clean_current_dict(raw_current)


def filter_daily(
    raw_daily: list[dict[str, Any]],
    *,
    timezone_name: str = BUSINESS_TZ.key,
    now: datetime | None = None,
) -> list[dict[str, Any]]:
    """Keep up to 5 days from today (in `timezone_name`) onward, never serving past days."""
    current_time = _as_utc(now or datetime.now(UTC))
    today = current_time.astimezone(ZoneInfo(timezone_name)).date()
    valid: list[dict[str, Any]] = []
    for day in raw_daily:
        if not isinstance(day, dict):
            continue
        raw_date = day.get("date")
        try:
            day_date = raw_date if isinstance(raw_date, date) else date.fromisoformat(str(raw_date))
        except ValueError:
            continue
        if day_date < today:
            continue
        code = day.get("weather_code")
        max_c = _finite_float(day.get("max_c"))
        min_c = _finite_float(day.get("min_c"))
        if isinstance(code, bool) or not isinstance(code, int) or max_c is None or min_c is None:
            continue
        precip_mm = _finite_float(day.get("precipitation_mm"))
        valid.append(
            {
                "date": day_date,
                "weather_code": code,
                "max_c": max_c,
                "min_c": min_c,
                "precipitation_chance": None,
                "precipitation_mm": round(precip_mm, 1) if precip_mm is not None else None,
            }
        )
    valid.sort(key=lambda item: item["date"])
    return valid[:FORECAST_DAYS]


def parse_forecast(
    payload: dict[str, Any],
    *,
    timezone_name: str = BUSINESS_TZ.key,
    now: datetime | None = None,
    expires_at: datetime | None = None,
    last_modified: str | None = None,
) -> Forecast:
    """Parse a MET Norway Locationforecast 2.0 complete payload into a Forecast."""
    if not isinstance(payload, dict):
        raise ValueError("Weather payload must be a JSON object.")
    props = payload.get("properties")
    if not isinstance(props, dict):
        raise ValueError("Missing properties object in weather payload.")
    timeseries = props.get("timeseries")
    if not isinstance(timeseries, list):
        raise ValueError("Missing timeseries list in weather payload.")

    current_time = _as_utc(now or datetime.now(UTC))
    tz = ZoneInfo(timezone_name)
    today = current_time.astimezone(tz).date()
    meta = props.get("meta") if isinstance(props.get("meta"), dict) else {}
    source_updated_at = _parse_iso_utc(meta.get("updated_at")) if meta else None

    samples: list[dict[str, Any]] = []
    by_day: dict[date, dict[str, Any]] = {}

    for item in timeseries:
        if not isinstance(item, dict):
            continue
        entry_dt = _parse_iso_utc(item.get("time"))
        data = item.get("data")
        if entry_dt is None or not isinstance(data, dict):
            continue

        instant = data.get("instant")
        details = instant.get("details") if isinstance(instant, dict) else None
        temp = _finite_float(details.get("air_temperature")) if isinstance(details, dict) else None
        wind_ms = _finite_float(details.get("wind_speed")) if isinstance(details, dict) else None
        wind_kph = round(wind_ms * 3.6, 1) if wind_ms is not None else None
        symbol = _entry_symbol_code(data)

        if temp is not None and symbol is not None:
            samples.append(
                {
                    "time": entry_dt.isoformat(),
                    "temperature_c": round(temp, 1),
                    "weather_code": symbol,
                    "wind_kph": wind_kph,
                }
            )

        local_dt = entry_dt.astimezone(tz)
        local_day = local_dt.date()
        bucket = by_day.setdefault(
            local_day,
            {
                "temps": [],
                "rain_values": [],
                "day_symbols": [],
                "all_symbols": [],
            },
        )
        if temp is not None:
            bucket["temps"].append(temp)

        next_6 = data.get("next_6_hours")
        if isinstance(next_6, dict) and isinstance(next_6.get("details"), dict):
            d6 = next_6["details"]
            for key in ("air_temperature_max", "air_temperature_min"):
                val = _finite_float(d6.get(key))
                if val is not None:
                    bucket["temps"].append(val)

        precip = _entry_precip_mm(data)
        if precip is not None:
            bucket["rain_values"].append(precip)

        if symbol is not None:
            bucket["all_symbols"].append(symbol)
            if 6 <= local_dt.hour < 18:
                bucket["day_symbols"].append(symbol)

    samples.sort(key=lambda s: s["time"])
    trimmed_samples = samples[:MAX_CACHED_SAMPLES]
    raw_current: dict[str, Any] | None = None
    if trimmed_samples:
        primary = select_current({"entries": trimmed_samples}, now=current_time)
        base = primary if primary is not None else _clean_current_dict(trimmed_samples[0])
        if base is not None:
            raw_current = {**base, "entries": trimmed_samples}

    daily: list[dict[str, Any]] = []
    for local_day in sorted(by_day):
        if local_day < today:
            continue
        bucket = by_day[local_day]
        temps: list[float] = bucket["temps"]
        if len(temps) < 2:
            continue
        symbols: list[int] = bucket["day_symbols"] or bucket["all_symbols"]
        if not symbols:
            continue
        code = max(symbols, key=lambda s: _WMO_SEVERITY.get(s, -1))
        rain_values: list[float] = bucket["rain_values"]
        rain_mm = round(sum(rain_values), 1) if rain_values else None
        daily.append(
            {
                "date": local_day,
                "weather_code": code,
                "max_c": round(max(temps), 1),
                "min_c": round(min(temps), 1),
                "precipitation_chance": None,
                "precipitation_mm": rain_mm,
            }
        )

    expiry = expires_at or (current_time + timedelta(seconds=_effective_cache_seconds()))
    return Forecast(
        current=raw_current,
        daily=daily[:FORECAST_DAYS],
        fetched_at=current_time,
        expires_at=_as_utc(expiry),
        source_updated_at=source_updated_at,
        last_modified=last_modified,
    )


async def request_forecast(
    latitude: float,
    longitude: float,
    *,
    elevation_m: int | None = None,
    if_modified_since: str | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> FetchResult:
    """Call MET Norway Locationforecast 2.0; raises on HTTP, network, or config errors."""
    settings = get_settings()
    contact = resolve_contact()
    if not contact:
        raise RuntimeError("MET Norway contact is not configured.")

    lat = round(latitude, 3)
    lon = round(longitude, 3)
    if lat == 0:
        lat = 0.0
    if lon == 0:
        lon = 0.0
    params: dict[str, Any] = {"lat": lat, "lon": lon}
    if elevation_m is not None:
        params["altitude"] = int(elevation_m)

    headers = {"User-Agent": f"raw-escape-api/1.0 {contact}"}
    if if_modified_since:
        headers["If-Modified-Since"] = if_modified_since

    now = datetime.now(UTC)
    async with httpx.AsyncClient(
        timeout=settings.weather_timeout_seconds,
        follow_redirects=True,
        transport=transport,
    ) as client:
        response = await client.get(
            settings.met_norway_forecast_url, params=params, headers=headers
        )
        expires_at = _parse_expires(response.headers.get("Expires"), now)
        last_modified = response.headers.get("Last-Modified")
        if response.status_code == 304:
            return FetchResult(
                status="not_modified",
                payload=None,
                expires_at=expires_at,
                last_modified=last_modified or if_modified_since,
            )
        response.raise_for_status()
        payload = response.json()
        return FetchResult(
            status="ok",
            payload=payload,
            expires_at=expires_at,
            last_modified=last_modified,
        )


def store_in_memory(key: str, forecast: Forecast) -> None:
    """Refresh this worker's memory cache from a DB row (e.g. after 304 or cross-worker hit)."""
    ttl = max(
        0.0,
        (_as_utc(forecast.expires_at) - datetime.now(UTC)).total_seconds(),
    )
    if ttl > 0:
        _cache[key] = (time.monotonic() + ttl, forecast)


async def get_forecast(
    latitude: float,
    longitude: float,
    *,
    elevation_m: int | None = None,
    timezone_name: str = BUSINESS_TZ.key,
    if_modified_since: str | None = None,
    force_refresh: bool = False,
) -> Forecast | NotModified | None:
    """Fetch a MET Norway forecast with per-key locking and failure back-off."""
    global _missing_contact_logged
    if not resolve_contact():
        if not _missing_contact_logged:
            _missing_contact_logged = True
            logger.info(
                "MET Norway weather disabled: set WEATHER_CONTACT or an https PUBLIC_SITE_URL."
            )
        return None

    settings = get_settings()
    key = make_cache_key(latitude, longitude, elevation_m, timezone_name)
    cached = _cache.get(key)
    if cached and cached[0] > time.monotonic() and (not force_refresh or cached[1] is None):
        return cached[1]

    lock = _locks.setdefault(key, asyncio.Lock())
    async with lock:
        cached = _cache.get(key)
        if cached and cached[0] > time.monotonic() and (not force_refresh or cached[1] is None):
            return cached[1]
        try:
            result = await request_forecast(
                round(latitude, 3),
                round(longitude, 3),
                elevation_m=elevation_m,
                if_modified_since=if_modified_since,
            )
            if result.status == "not_modified":
                return NotModified(
                    expires_at=result.expires_at,
                    last_modified=result.last_modified,
                )
            if result.payload is None:
                forecast: Forecast | None = None
            else:
                forecast = parse_forecast(
                    result.payload,
                    timezone_name=timezone_name,
                    expires_at=result.expires_at,
                    last_modified=result.last_modified,
                )
                if forecast.current is None and not forecast.daily:
                    forecast = None
        except Exception:  # noqa: BLE001 - any failure falls back to stale/unavailable
            logger.warning("MET Norway forecast unavailable for %s", key, exc_info=True)
            forecast = None

        if forecast is not None:
            ttl = max(
                float(_effective_cache_seconds()),
                (_as_utc(forecast.expires_at) - datetime.now(UTC)).total_seconds(),
            )
        else:
            ttl = float(settings.weather_failure_cache_seconds)
        _cache[key] = (time.monotonic() + ttl, forecast)
        return forecast
