"""Pydantic contracts for staff availability (time off) and coordinator warnings."""

import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.schemas.public import CamelModel

MAX_TIME_OFF_DAYS = 60
MAX_RANGE_DAYS = 62
MAX_AHEAD_DAYS = 365


class StaffTimeOffCreateRequest(CamelModel):
    start_date: date
    end_date: date
    note: str | None = Field(default=None, max_length=160)

    @field_validator("note", mode="before")
    @classmethod
    def _blank_note_to_none(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value

    @model_validator(mode="after")
    def _validate_dates(self) -> "StaffTimeOffCreateRequest":
        if self.end_date < self.start_date:
            raise ValueError("endDate must be on or after startDate.")
        if (self.end_date - self.start_date).days + 1 > MAX_TIME_OFF_DAYS:
            raise ValueError(f"Time off cannot exceed {MAX_TIME_OFF_DAYS} days.")
        return self


class StaffTimeOffManagerCreateRequest(StaffTimeOffCreateRequest):
    admin_user_id: uuid.UUID


class StaffTimeOffUpdateRequest(CamelModel):
    start_date: date | None = None
    end_date: date | None = None
    note: str | None = Field(default=None, max_length=160)

    @field_validator("note", mode="before")
    @classmethod
    def _blank_note_to_none(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value

    @model_validator(mode="after")
    def _reject_null_dates(self) -> "StaffTimeOffUpdateRequest":
        if "start_date" in self.model_fields_set and self.start_date is None:
            raise ValueError("startDate cannot be null.")
        if "end_date" in self.model_fields_set and self.end_date is None:
            raise ValueError("endDate cannot be null.")
        return self


class StaffTimeOffResponse(CamelModel):
    id: uuid.UUID
    admin_user_id: uuid.UUID
    admin_name: str | None = None
    start_date: date
    end_date: date
    note: str | None = None
    created_by_admin_id: uuid.UUID | None = None
    created_at: datetime
    updated_at: datetime


class CoordinatorDepartureItem(CamelModel):
    batch_id: uuid.UUID
    batch_code: str
    trip_title: str
    start_date: date
    end_date: date
    status: str


class StaffAvailabilityRow(CamelModel):
    admin_user_id: uuid.UUID
    full_name: str
    role: str
    time_off: list[StaffTimeOffResponse] = Field(default_factory=list)
    departures: list[CoordinatorDepartureItem] = Field(default_factory=list)


class AvailabilityBoardResponse(CamelModel):
    from_date: date
    to_date: date
    staff: list[StaffAvailabilityRow] = Field(default_factory=list)


CoordinatorWarningKind = Literal["overlap_batch", "time_off"]


class CoordinatorWarning(CamelModel):
    kind: CoordinatorWarningKind
    message: str
    start_date: date
    end_date: date
    other_batch_id: uuid.UUID | None = None
    other_batch_code: str | None = None
    other_trip_title: str | None = None
    time_off_id: uuid.UUID | None = None
