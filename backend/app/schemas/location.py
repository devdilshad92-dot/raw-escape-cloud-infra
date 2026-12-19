"""Schemas for the reusable location library."""

import math
import re
import uuid
from datetime import datetime
from typing import Literal
from zoneinfo import available_timezones

from pydantic import Field, field_validator, model_validator

from app.models.location import LocationRelation, LocationStatus, LocationType
from app.schemas.public import CamelModel

_COUNTRY_CODE_RE = re.compile(r"^[A-Za-z]{2}$")
_AVAILABLE_TIMEZONES: frozenset[str] = frozenset(available_timezones())


def _blank_to_none(value: object) -> object:
    if isinstance(value, str):
        stripped = value.strip()
        return stripped or None
    return value


def _strip_required(value: object) -> object:
    return value.strip() if isinstance(value, str) else value


def _clean_string_list(
    value: object, *, max_items: int, max_length: int, label: str
) -> list[str]:
    if not isinstance(value, list):
        raise ValueError(f"{label} must be a list.")
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in value:
        if not isinstance(raw, str):
            raise ValueError(f"Each item in {label} must be text.")
        item = raw.strip()
        if not item:
            continue
        if len(item) > max_length:
            raise ValueError(f"Each item in {label} must be at most {max_length} characters.")
        key = item.casefold()
        if key in seen:
            continue
        seen.add(key)
        cleaned.append(item)
    if len(cleaned) > max_items:
        raise ValueError(f"{label} may contain at most {max_items} items.")
    return cleaned


class LocationRelatedInput(CamelModel):
    location_id: uuid.UUID
    relation: LocationRelation


class LocationWriteRequest(CamelModel):
    """Create or full-replace payload for a library place."""

    name: str = Field(min_length=1, max_length=150)
    alt_names: list[str] = Field(default_factory=list, max_length=10)
    types: list[LocationType] = Field(min_length=1, max_length=6)
    parent_id: uuid.UUID | None = None
    country: str | None = Field(default=None, max_length=80)
    country_code: str | None = Field(default=None, max_length=2)
    state: str | None = Field(default=None, max_length=80)
    districts: list[str] = Field(default_factory=list, max_length=5)
    region: str | None = Field(default=None, max_length=120)
    town: str | None = Field(default=None, max_length=120)
    latitude: float | None = Field(default=None, ge=-90, le=90, allow_inf_nan=False)
    longitude: float | None = Field(default=None, ge=-180, le=180, allow_inf_nan=False)
    elevation_m: int | None = Field(default=None, ge=-500, le=9000)
    timezone: str | None = Field(default=None, max_length=64)
    description: str | None = Field(default=None, max_length=2000)
    source: str | None = Field(default=None, max_length=200)
    source_reference: str | None = Field(default=None, max_length=300)
    is_public: bool = False
    related: list[LocationRelatedInput] = Field(default_factory=list, max_length=30)
    confirm_duplicate: bool = False

    _strip_name = field_validator("name", mode="before")(_strip_required)
    _clean_optional = field_validator(
        "country",
        "country_code",
        "state",
        "region",
        "town",
        "timezone",
        "description",
        "source",
        "source_reference",
        mode="before",
    )(_blank_to_none)

    @field_validator("alt_names", mode="before")
    @classmethod
    def clean_alt_names(cls, value: object) -> object:
        if value is None:
            return []
        return _clean_string_list(value, max_items=10, max_length=150, label="altNames")

    @field_validator("districts", mode="before")
    @classmethod
    def clean_districts(cls, value: object) -> object:
        if value is None:
            return []
        return _clean_string_list(value, max_items=5, max_length=80, label="districts")

    @field_validator("types")
    @classmethod
    def unique_types(cls, value: list[LocationType]) -> list[LocationType]:
        if len(set(value)) != len(value):
            raise ValueError("types must not contain duplicates.")
        return value

    @field_validator("country_code")
    @classmethod
    def validate_country_code(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if not _COUNTRY_CODE_RE.match(value):
            raise ValueError("countryCode must be 2 letters.")
        return value.upper()

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if value not in _AVAILABLE_TIMEZONES:
            raise ValueError("timezone must be a valid IANA timezone name.")
        return value

    @field_validator("related")
    @classmethod
    def unique_related(cls, value: list[LocationRelatedInput]) -> list[LocationRelatedInput]:
        seen: set[tuple[uuid.UUID, LocationRelation]] = set()
        for item in value:
            pair = (item.location_id, item.relation)
            if pair in seen:
                raise ValueError("related must not contain duplicate links.")
            seen.add(pair)
        return value

    @model_validator(mode="after")
    def validate_coordinates(self) -> "LocationWriteRequest":
        has_lat = self.latitude is not None
        has_lng = self.longitude is not None
        if has_lat != has_lng:
            raise ValueError("Set both latitude and longitude, or leave both empty.")
        if has_lat and (not math.isfinite(self.latitude) or not math.isfinite(self.longitude)):
            raise ValueError("Coordinates must be finite numbers.")
        return self


class LocationSummaryResponse(CamelModel):
    id: uuid.UUID
    name: str
    alt_names: list[str]
    types: list[LocationType]
    parent_id: uuid.UUID | None = None
    parent_name: str | None = None
    country: str | None = None
    country_code: str | None = None
    state: str | None = None
    districts: list[str]
    region: str | None = None
    town: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    elevation_m: int | None = None
    timezone: str | None = None
    status: LocationStatus
    is_public: bool
    is_archived: bool
    map_url: str | None = None
    missing: list[str]
    trip_count: int
    updated_at: datetime


class LocationRelatedItem(CamelModel):
    id: uuid.UUID
    name: str
    types: list[LocationType]
    relation: LocationRelation
    direction: Literal["out", "in"]
    is_archived: bool


class LocationChildItem(CamelModel):
    id: uuid.UUID
    name: str
    types: list[LocationType]
    is_archived: bool


class LocationDetailResponse(LocationSummaryResponse):
    description: str | None = None
    source: str | None = None
    source_reference: str | None = None
    verified_at: datetime | None = None
    verified_by_name: str | None = None
    created_at: datetime
    related: list[LocationRelatedItem]
    children: list[LocationChildItem]


class LocationListResponse(CamelModel):
    items: list[LocationSummaryResponse]
    total: int
    page: int
    page_size: int


class LocationUsageTripItem(CamelModel):
    id: uuid.UUID
    title: str
    slug: str
    is_published: bool


class LocationUsageResponse(CamelModel):
    trips: list[LocationUsageTripItem]


class LocationFacetsResponse(CamelModel):
    countries: list[str]
    states: list[str]
    districts: list[str]


class LocationDuplicate(CamelModel):
    id: uuid.UUID
    name: str
    state: str | None = None
    districts: list[str]
    distance_m: int | None = None
    reason: Literal["same_name", "nearby"]
    is_archived: bool
