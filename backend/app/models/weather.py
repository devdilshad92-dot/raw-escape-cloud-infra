from datetime import datetime
from typing import Any

from sqlalchemy import JSON, DateTime, String
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class WeatherForecastCache(Base):
    """Last good MET Norway forecast per location/elevation/timezone, shared by workers.

    Each worker also keeps an in-memory copy; this row lets one worker reuse a forecast
    fetched by another until `expires_at`, and keeps `last_modified` for conditional 304
    refreshes plus up to 24 hours of stale fallback during upstream outages.
    """

    __tablename__ = "weather_forecast_cache"

    cache_key: Mapped[str] = mapped_column(String(80), primary_key=True)
    current: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    daily: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    source_updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_modified: Mapped[str | None] = mapped_column(String(64), nullable=True)
