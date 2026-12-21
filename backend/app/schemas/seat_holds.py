import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import Field, field_validator

from app.schemas.public import CamelModel

SeatHoldStatusLiteral = Literal["ACTIVE", "RELEASED", "EXPIRED", "CONVERTED"]


class SeatHoldCreateRequest(CamelModel):
    batch_id: uuid.UUID
    label: str = Field(min_length=2, max_length=150)
    seats: int = Field(ge=1, le=500)
    expires_at: datetime
    lead_id: uuid.UUID | None = None
    quotation_id: uuid.UUID | None = None
    note: str | None = Field(default=None, max_length=300)

    @field_validator("label")
    @classmethod
    def strip_label(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Label must be at least 2 characters.")
        return cleaned

    @field_validator("note")
    @classmethod
    def blank_note_is_none(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip() or None


class SeatHoldExtendRequest(CamelModel):
    expires_at: datetime


class SeatHoldReleaseRequest(CamelModel):
    reason: str = Field(min_length=3, max_length=200)

    @field_validator("reason")
    @classmethod
    def strip_reason(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 3:
            raise ValueError("Reason must be at least 3 characters.")
        return cleaned


class SeatHoldResponse(CamelModel):
    id: uuid.UUID
    batch_id: uuid.UUID
    batch_code: str
    trip_title: str
    start_date: date
    label: str
    seats: int
    status: SeatHoldStatusLiteral
    expires_at: datetime
    minutes_left: int
    lead_id: uuid.UUID | None = None
    quotation_id: uuid.UUID | None = None
    note: str | None = None
    created_by_admin_id: uuid.UUID | None = None
    closed_at: datetime | None = None
    converted_booking_id: uuid.UUID | None = None
    created_at: datetime
    updated_at: datetime
