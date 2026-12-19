"""Schemas for reusable trek-form starter templates."""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import ConfigDict, Field, field_validator, model_validator
from pydantic.alias_generators import to_camel

from app.schemas.brochure import BrochureSectionsSchema
from app.schemas.public import (
    MAX_DAY_NOTES_LENGTH,
    MAX_DAY_TERRAIN,
    MAX_DAY_TRANSPORT,
    MAX_ITINERARY_MEALS,
    MAX_TRIP_TAG_LIST,
    MAX_VIBE_BADGES,
    CamelModel,
    PackingCategorySchema,
    VibeBadge,
    clean_meals_list,
    clean_tag_list,
    clean_vibe_badges,
)

MAX_TEMPLATE_DAYS = 30
MAX_TEMPLATE_LIST_ITEMS = 60
MAX_TEMPLATE_LIST_ITEM_LENGTH = 300

TrekTemplateSectionKey = Literal[
    "durationLabel",
    "difficulty",
    "itinerary",
    "inclusions",
    "exclusions",
    "packingList",
    "dietOptions",
    "bestSeasons",
    "vibeBadges",
    "brochureSections",
]

SECTION_KEY_TO_FIELD: dict[str, str] = {
    "durationLabel": "duration_label",
    "difficulty": "difficulty",
    "itinerary": "itinerary",
    "inclusions": "inclusions",
    "exclusions": "exclusions",
    "packingList": "packing_list",
    "dietOptions": "diet_options",
    "bestSeasons": "best_seasons",
    "vibeBadges": "vibe_badges",
    "brochureSections": "brochure_sections",
}


def _strip_optional(value: object) -> object:
    if isinstance(value, str):
        return " ".join(value.split()) or None
    return value


def _strip_required(value: object) -> object:
    return " ".join(value.split()) if isinstance(value, str) else value


def _clean_text_lines(value: object) -> object:
    if value is None:
        return None
    if not isinstance(value, list):
        return value
    cleaned: list[str] = []
    for raw in value:
        if not isinstance(raw, str):
            raise ValueError("Each item must be text.")
        item = raw.strip()
        if not item:
            continue
        if len(item) > MAX_TEMPLATE_LIST_ITEM_LENGTH:
            raise ValueError(
                f"Each item must be {MAX_TEMPLATE_LIST_ITEM_LENGTH} characters or fewer."
            )
        cleaned.append(item)
    if len(cleaned) > MAX_TEMPLATE_LIST_ITEMS:
        raise ValueError(f"At most {MAX_TEMPLATE_LIST_ITEMS} items are allowed.")
    return cleaned


class TemplateItineraryDaySchema(CamelModel):
    """Reusable day skeleton: never includes altitudes, distances, durations, or places."""

    model_config = ConfigDict(
        populate_by_name=True,
        alias_generator=to_camel,
        extra="forbid",
    )

    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=4000)
    stay: str | None = Field(default=None, max_length=80)
    meals: list[str] = Field(default_factory=list, max_length=MAX_ITINERARY_MEALS)
    terrain: list[str] = Field(default_factory=list, max_length=MAX_DAY_TERRAIN)
    transport: list[str] = Field(default_factory=list, max_length=MAX_DAY_TRANSPORT)
    notes: str | None = Field(default=None, max_length=MAX_DAY_NOTES_LENGTH)

    _clean_title = field_validator("title", mode="before")(_strip_required)
    _clean_opt = field_validator("stay", "notes", mode="before")(_strip_optional)

    @field_validator("description", mode="before")
    @classmethod
    def strip_description(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("meals", mode="before")
    @classmethod
    def clean_meals(cls, value: object) -> object:
        return clean_meals_list(value)

    @field_validator("terrain", mode="before")
    @classmethod
    def clean_terrain(cls, value: object) -> object:
        return clean_tag_list(value, max_items=MAX_DAY_TERRAIN, label="terrain")

    @field_validator("transport", mode="before")
    @classmethod
    def clean_transport(cls, value: object) -> object:
        return clean_tag_list(value, max_items=MAX_DAY_TRANSPORT, label="transport")


class TrekTemplateContent(CamelModel):
    """Starter sections saved on a template; prices, dates, staff, and coords are forbidden."""

    model_config = ConfigDict(
        populate_by_name=True,
        alias_generator=to_camel,
        extra="forbid",
    )

    duration_label: str | None = Field(default=None, min_length=1, max_length=60)
    difficulty: str | None = Field(default=None, min_length=2, max_length=40)
    itinerary: list[TemplateItineraryDaySchema] | None = Field(
        default=None, max_length=MAX_TEMPLATE_DAYS
    )
    inclusions: list[str] | None = Field(default=None, max_length=MAX_TEMPLATE_LIST_ITEMS)
    exclusions: list[str] | None = Field(default=None, max_length=MAX_TEMPLATE_LIST_ITEMS)
    packing_list: list[PackingCategorySchema] | None = Field(default=None, max_length=12)
    diet_options: list[str] | None = Field(default=None, max_length=MAX_TRIP_TAG_LIST)
    best_seasons: list[str] | None = Field(default=None, max_length=MAX_TRIP_TAG_LIST)
    vibe_badges: list[VibeBadge] | None = Field(default=None, max_length=MAX_VIBE_BADGES)
    brochure_sections: BrochureSectionsSchema | None = None

    _clean_lines = field_validator("duration_label", "difficulty", mode="before")(_strip_optional)
    _clean_lists = field_validator("inclusions", "exclusions", mode="before")(_clean_text_lines)

    @field_validator("diet_options", mode="before")
    @classmethod
    def clean_diet(cls, value: object) -> object:
        if value is None:
            return None
        return clean_tag_list(value, max_items=MAX_TRIP_TAG_LIST, label="dietOptions")

    @field_validator("best_seasons", mode="before")
    @classmethod
    def clean_seasons(cls, value: object) -> object:
        if value is None:
            return None
        return clean_tag_list(value, max_items=MAX_TRIP_TAG_LIST, label="bestSeasons")

    @field_validator("vibe_badges", mode="before")
    @classmethod
    def clean_vibes(cls, value: object) -> object:
        if value is None:
            return None
        return clean_vibe_badges(value)

    @model_validator(mode="after")
    def require_at_least_one_section(self) -> "TrekTemplateContent":
        present = [
            field_name for field_name in self.model_fields if getattr(self, field_name) is not None
        ]
        if not present:
            raise ValueError("Include at least one section in the template.")
        return self


class TrekTemplateWriteRequest(CamelModel):
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=300)
    content: TrekTemplateContent

    _clean_name = field_validator("name", mode="before")(_strip_required)
    _clean_desc = field_validator("description", mode="before")(_strip_optional)


class TrekTemplateFromTripRequest(CamelModel):
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=300)
    sections: list[TrekTemplateSectionKey] = Field(min_length=1)

    _clean_name = field_validator("name", mode="before")(_strip_required)
    _clean_desc = field_validator("description", mode="before")(_strip_optional)


class TrekTemplateSummaryResponse(CamelModel):
    id: uuid.UUID
    name: str
    description: str | None = None
    sections: list[str]
    day_count: int
    is_archived: bool
    updated_at: datetime


class TrekTemplateDetailResponse(TrekTemplateSummaryResponse):
    content: TrekTemplateContent
    created_at: datetime
