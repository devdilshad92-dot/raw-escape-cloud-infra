import uuid
from datetime import date, datetime

from pydantic import Field, field_validator

from app.schemas.public import CamelModel


class WaitlistJoinRequest(CamelModel):
    """Public sign-up for a sold-out batch. Joining again with the same email updates it."""

    name: str = Field(min_length=2, max_length=150)
    email: str = Field(min_length=3, max_length=255)
    phone: str = Field(min_length=7, max_length=32)
    seats_requested: int = Field(default=1, ge=1, le=20)
    whatsapp_opt_in: bool = False

    @field_validator("name", "phone")
    @classmethod
    def strip_required_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank.")
        return cleaned

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        local, sep, domain = normalized.partition("@")
        if not sep or not local or "." not in domain:
            raise ValueError("Enter a valid email address.")
        return normalized


class WaitlistJoinResponse(CamelModel):
    """Deliberately minimal: never reveals other people on the list."""

    batch_id: uuid.UUID
    seats_requested: int
    joined: bool = True


class AdminWaitlistEntryResponse(CamelModel):
    id: uuid.UUID
    batch_id: uuid.UUID
    batch_code: str
    trip_title: str
    start_date: date
    seats_left: int
    name: str
    email: str
    phone: str
    seats_requested: int
    whatsapp_opt_in: bool
    notified_at: datetime | None = None
    notification_status: str | None = None
    created_at: datetime
