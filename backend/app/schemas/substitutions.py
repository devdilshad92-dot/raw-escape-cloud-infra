import uuid
from datetime import date, datetime

from pydantic import Field, field_validator

from app.schemas.public import CamelModel


class TravelerSubstituteRequest(CamelModel):
    """A new person takes an existing traveller's seat."""

    full_name: str = Field(min_length=2, max_length=150)
    phone: str | None = Field(default=None, max_length=32)
    dob: date | None = None
    gender: str | None = Field(default=None, max_length=32)
    reason: str = Field(min_length=3, max_length=200)
    # Required: a substitution from a stale roster view must be refused, and a replayed
    # double-submit meets a bumped revision and gets 409 instead of swapping twice.
    expected_roster_revision: int = Field(ge=0)

    @field_validator("full_name", "reason", mode="before")
    @classmethod
    def collapse_spaces(cls, value: object) -> object:
        return " ".join(value.split()) if isinstance(value, str) else value

    @field_validator("phone", "gender", mode="before")
    @classmethod
    def blank_is_none(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value


class TravelerSubstitutionResponse(CamelModel):
    id: uuid.UUID
    old_traveler_id: uuid.UUID | None
    new_traveler_id: uuid.UUID | None
    old_name: str
    new_name: str
    reason: str
    admin_name: str | None = None
    created_at: datetime
