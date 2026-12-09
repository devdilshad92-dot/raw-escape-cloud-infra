from datetime import datetime
from typing import Any

from sqlalchemy import JSON, DateTime, Numeric
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class WeatherForecastCache(Base):
    """Last good Open-Meteo forecast per rounded location, shared by every worker process.

    Each worker also keeps a short in-memory copy; this row means a forecast fetched by one
    worker is reused by the others until `expires_at`, instead of each fetching its own.
    """

    __tablename__ = "weather_forecast_cache"

    latitude: Mapped[float] = mapped_column(Numeric(6, 2, asdecimal=False), primary_key=True)
    longitude: Mapped[float] = mapped_column(Numeric(6, 2, asdecimal=False), primary_key=True)
    current: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    daily: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
