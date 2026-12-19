"""Admin weather preview endpoint backed by the cached MET Norway service."""

import math
from typing import Annotated
from zoneinfo import available_timezones

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.core.exceptions import AppError
from app.core.rate_limit import weather_preview_rate_limiter
from app.models import AdminRoleSlug, AdminUser
from app.schemas.public import TripWeatherSchema
from app.services.weather import preview_weather

admin_weather_router = APIRouter(prefix="/admin", tags=["admin-weather"])

_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.CONTENT_MANAGER)
_AVAILABLE_TIMEZONES: frozenset[str] = frozenset(available_timezones())
_PREVIEW_RATE_LIMIT = 30
_PREVIEW_WINDOW_SECONDS = 60


@admin_weather_router.get("/weather/preview", response_model=TripWeatherSchema)
async def admin_weather_preview(
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_GUARD)],
    latitude: Annotated[float, Query(ge=-90, le=90)],
    longitude: Annotated[float, Query(ge=-180, le=180)],
    elevation_m: Annotated[int | None, Query(alias="elevationM", ge=-500, le=9000)] = None,
    timezone: Annotated[str | None, Query(max_length=64)] = None,
) -> TripWeatherSchema:
    if not math.isfinite(latitude) or not math.isfinite(longitude):
        raise AppError("latitude and longitude must be finite numbers.", status_code=422)
    cleaned_tz = timezone.strip() if timezone else None
    if cleaned_tz and cleaned_tz not in _AVAILABLE_TIMEZONES:
        raise AppError("timezone must be a valid IANA timezone name.", status_code=422)
    weather_preview_rate_limiter.check(
        f"weather-preview:{admin.id}",
        _PREVIEW_RATE_LIMIT,
        _PREVIEW_WINDOW_SECONDS,
    )
    return await preview_weather(
        db,
        latitude=latitude,
        longitude=longitude,
        elevation_m=elevation_m,
        timezone_name=cleaned_tz or None,
    )
