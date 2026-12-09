"""Trek-page base-camp weather, served from a cached Open-Meteo forecast."""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import NotFoundError
from app.integrations.weather import open_meteo
from app.models import SiteSettings, Trip
from app.schemas.public import TripWeatherSchema, resolve_live_weather

UNAVAILABLE = TripWeatherSchema(available=False)


async def get_trip_weather(db: AsyncSession, slug: str) -> TripWeatherSchema:
    trip = await db.scalar(select(Trip).where(Trip.slug == slug, Trip.is_published.is_(True)))
    if trip is None:
        raise NotFoundError(f"Trip '{slug}' was not found.")
    settings = await db.scalar(select(SiteSettings).limit(1))
    config = resolve_live_weather(settings.live_weather if settings else None)
    if not config.enabled or trip.latitude is None or trip.longitude is None:
        return UNAVAILABLE

    forecast = await open_meteo.get_forecast(trip.latitude, trip.longitude)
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
