"""Pydantic v2 contracts for privacy-preserving brochure download analytics."""

import uuid
from datetime import date
from typing import Literal

from pydantic import Field

from app.schemas.public import CamelModel

BrochureDownloadSource = Literal["featured", "alternative", "expanded", "selector", "direct"]


class BrochureEditionStat(CamelModel):
    edition: str
    label: str | None = None
    downloads: int = 0
    share: float = 0.0


class BrochureTripStat(CamelModel):
    trip_id: uuid.UUID
    title: str
    slug: str
    downloads: int = 0


class BrochureSourceStat(CamelModel):
    source: str
    downloads: int = 0


class BrochureDailyStat(CamelModel):
    day: date
    downloads: int = 0


class BrochureAnalyticsResponse(CamelModel):
    date_from: date
    date_to: date
    total: int = 0
    previous_total: int = 0
    by_edition: list[BrochureEditionStat] = Field(default_factory=list)
    by_trip: list[BrochureTripStat] = Field(default_factory=list)
    by_source: list[BrochureSourceStat] = Field(default_factory=list)
    daily: list[BrochureDailyStat] = Field(default_factory=list)
    measurement: str
