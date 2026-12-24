import uuid
from datetime import datetime
from typing import Literal

from pydantic import Field, field_validator

from app.schemas.public import CamelModel

OrganizationKind = Literal["COLLEGE", "COMPANY"]


def _collapse(value: object) -> object:
    if isinstance(value, str):
        return " ".join(value.split()) or None
    return value


class OrganizationCreateRequest(CamelModel):
    name: str = Field(min_length=2, max_length=150)
    kind: OrganizationKind
    city: str | None = Field(default=None, max_length=80)
    notes: str | None = Field(default=None, max_length=2000)
    # Staff confirm they mean a new record after seeing a likely duplicate.
    confirm_new: bool = False

    _clean = field_validator("name", "city", mode="before")(_collapse)


class OrganizationUpdateRequest(CamelModel):
    name: str | None = Field(default=None, min_length=2, max_length=150)
    city: str | None = Field(default=None, max_length=80)
    notes: str | None = Field(default=None, max_length=2000)
    confirm_new: bool = False

    _clean = field_validator("name", "city", mode="before")(_collapse)


class OrganizationLinkRequest(CamelModel):
    """Link a lead, quotation or booking to an organization, or unlink with null."""

    organization_id: uuid.UUID | None = None


class BookingCoordinatorRequest(CamelModel):
    organization_id: uuid.UUID | None = None
    coordinator_name: str | None = Field(default=None, min_length=2, max_length=150)
    coordinator_phone: str | None = Field(default=None, max_length=32)
    coordinator_email: str | None = Field(default=None, max_length=255)

    _clean = field_validator(
        "coordinator_name", "coordinator_phone", "coordinator_email", mode="before"
    )(_collapse)

    @field_validator("coordinator_email")
    @classmethod
    def check_email(cls, value: str | None) -> str | None:
        if value is None:
            return None
        local, sep, domain = value.lower().partition("@")
        if not sep or not local or "." not in domain:
            raise ValueError("Enter a valid coordinator email address.")
        return value.lower()


class OrganizationSummary(CamelModel):
    id: uuid.UUID
    name: str
    kind: str
    city: str | None = None
    lead_count: int = 0
    quotation_count: int = 0
    booking_count: int = 0
    created_at: datetime


class OrganizationBookingRow(CamelModel):
    id: uuid.UUID
    public_reference: str
    status: str
    seat_count: int
    trip_title: str | None = None
    batch_code: str | None = None
    start_date: str | None = None
    coordinator_name: str | None = None


class OrganizationDetail(OrganizationSummary):
    notes: str | None = None
    bookings: list[OrganizationBookingRow] = Field(default_factory=list)
    seats_booked: int = 0
    # Captured money and refunds are reported separately, never netted silently.
    captured_paise: int = 0
    refunded_paise: int = 0


class OrganizationDuplicateResponse(CamelModel):
    candidates: list[OrganizationSummary]


ContactChannel = Literal["WHATSAPP", "INSTAGRAM", "CALL", "EMAIL", "MEETING", "OTHER"]
TimelineKind = Literal["NOTE", "ENQUIRY", "QUOTATION", "QUOTATION_ACCEPTED", "BOOKING", "PAYMENT"]


class OrganizationNoteCreateRequest(CamelModel):
    channel: ContactChannel
    summary: str = Field(min_length=2, max_length=1000)
    lead_id: uuid.UUID | None = None
    booking_id: uuid.UUID | None = None

    @field_validator("summary", mode="before")
    @classmethod
    def _strip(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class OrganizationTimelineEvent(CamelModel):
    at: datetime
    kind: TimelineKind
    title: str
    detail: str | None = None
    channel: str | None = None
    admin_name: str | None = None
    lead_id: uuid.UUID | None = None
    quotation_id: uuid.UUID | None = None
    booking_id: uuid.UUID | None = None
