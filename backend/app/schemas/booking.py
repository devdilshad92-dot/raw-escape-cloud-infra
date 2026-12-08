import uuid
from datetime import date, datetime

from pydantic import Field, field_validator, model_validator

from app.schemas.public import CamelModel


class TravelerCreateSchema(CamelModel):
    """Participant details submitted with a booking reservation."""

    full_name: str = Field(min_length=2, max_length=150)
    age: int | None = Field(default=None, ge=1, le=120)
    gender: str | None = Field(default=None, max_length=32)
    phone: str | None = Field(default=None, max_length=32)
    emergency_contact_name: str | None = Field(default=None, max_length=150)
    emergency_contact_phone: str | None = Field(default=None, max_length=32)
    medical_notes: str | None = Field(default=None, max_length=500)


class BookingCreateRequest(CamelModel):
    """Request payload to lock seats for an open departure batch."""

    batch_id: uuid.UUID
    seat_count: int = Field(ge=1, le=20)
    lead_name: str = Field(min_length=2, max_length=150)
    lead_email: str = Field(min_length=3, max_length=255)
    lead_phone: str = Field(min_length=7, max_length=32)
    pickup_point: str | None = Field(default=None, max_length=150)
    whatsapp_opt_in: bool = False
    travelers: list[TravelerCreateSchema] = Field(default_factory=list)
    notes: str | None = Field(default=None, max_length=500)
    idempotency_key: str | None = Field(default=None, min_length=8, max_length=128)

    @field_validator("lead_email")
    @classmethod
    def normalize_lead_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        local, sep, domain = normalized.partition("@")
        if not sep or not local or "." not in domain:
            raise ValueError("Enter a valid email address.")
        return normalized

    @field_validator("lead_name", "lead_phone")
    @classmethod
    def strip_required_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank.")
        return cleaned

    @model_validator(mode="after")
    def validate_traveler_count(self) -> "BookingCreateRequest":
        if self.travelers and len(self.travelers) != self.seat_count:
            raise ValueError(
                "When traveler details are supplied, count must match seatCount."
            )
        return self


class BookingCancelRequest(CamelModel):
    """Optional reason when cancelling an unpaid reservation."""

    reason: str | None = Field(default=None, max_length=255)


class TravelerResponseSchema(CamelModel):
    id: str
    full_name: str
    age: int | None = None
    gender: str | None = None
    phone: str | None = None
    emergency_contact_name: str | None = None
    emergency_contact_phone: str | None = None


class BookingStatusHistorySchema(CamelModel):
    from_status: str | None = None
    to_status: str
    reason: str | None = None
    actor_type: str
    created_at: datetime


class BookingBatchSummarySchema(CamelModel):
    id: str
    trip_slug: str
    trip_title: str
    batch_code: str
    start_date: date
    end_date: date
    location_summary: str
    duration_label: str


class BookingReservationResponse(CamelModel):
    """Booking summary returned upon reservation creation and verified lookup."""

    id: str
    public_reference: str
    lookup_token: str | None = None
    status: str
    seat_count: int
    unit_price_inr: int
    total_amount_inr: int
    total_formatted: str
    currency: str
    lead_name: str
    lead_email: str
    lead_phone: str
    pickup_point: str | None = None
    whatsapp_opt_in: bool
    reserved_until: datetime | None = None
    confirmed_at: datetime | None = None
    cancelled_at: datetime | None = None
    batch: BookingBatchSummarySchema
    travelers: list[TravelerResponseSchema]
    status_history: list[BookingStatusHistorySchema]

