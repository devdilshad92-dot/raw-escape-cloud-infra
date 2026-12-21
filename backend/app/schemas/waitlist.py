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
    offer_status: str = "WAITING"
    offered_at: datetime | None = None
    offer_expires_at: datetime | None = None
    offer_booking_reference: str | None = None
    created_at: datetime


class AdminWaitlistOfferLinkResponse(CamelModel):
    """Returned once when staff create an offer or rotate its link."""

    entry: AdminWaitlistEntryResponse
    offer_url: str


class WaitlistOfferTokenRequest(CamelModel):
    token: str = Field(min_length=8, max_length=256)

    @field_validator("token")
    @classmethod
    def strip_token(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 8:
            raise ValueError("Invalid offer token.")
        return cleaned


class WaitlistOfferAcceptRequest(WaitlistOfferTokenRequest):
    """Accepting needs the same consent and package choice as the normal checkout."""

    accepted_policy_id: uuid.UUID | None = None
    package_id: str | None = Field(default=None, max_length=40)


class WaitlistOfferPackage(CamelModel):
    id: str
    name: str
    price_inr: int


class WaitlistOfferPublicResponse(CamelModel):
    """Public view of a waitlist offer link: never reveals contact details or others."""

    trip_title: str
    trip_slug: str
    price_per_seat_inr: int
    packages: list[WaitlistOfferPackage] = Field(default_factory=list)
    batch_code: str
    start_date: date
    end_date: date
    seats_requested: int
    status: str
    expires_at: datetime | None = None
    first_name: str


class WaitlistOfferAcceptResponse(CamelModel):
    public_reference: str
    lookup_token: str
