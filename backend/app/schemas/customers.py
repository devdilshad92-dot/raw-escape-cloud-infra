import uuid
from datetime import date, datetime

from pydantic import Field, field_validator

from app.schemas.loyalty import LoyaltyEntryResponse
from app.schemas.public import CamelModel


def _blank_to_none(value: object) -> object:
    if isinstance(value, str):
        return value.strip() or None
    return value


def _clean_tags(value: object) -> object:
    if value is None:
        return None
    if not isinstance(value, list):
        raise ValueError("Tags must be a list of strings.")
    if len(value) > 10:
        raise ValueError("A customer can have at most 10 tags.")
    cleaned: list[str] = []
    seen: set[str] = set()
    for item in value:
        if not isinstance(item, str):
            raise ValueError("Each tag must be a string.")
        tag = item.strip()
        if not (1 <= len(tag) <= 24):
            raise ValueError("Each tag must be between 1 and 24 characters.")
        key = tag.casefold()
        if key in seen:
            continue
        seen.add(key)
        cleaned.append(tag)
    return cleaned


class CustomerSearchRequest(CamelModel):
    query: str | None = Field(default=None, max_length=120)
    tag: str | None = Field(default=None, max_length=24)
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=25, ge=1, le=100)

    _blank = field_validator("query", "tag", mode="before")(_blank_to_none)


class CustomerListItem(CamelModel):
    id: uuid.UUID
    phone: str
    full_name: str
    email: str | None
    tags: list[str]
    marketing_consent: bool
    bookings_count: int
    trips_completed: int
    last_trip_date: date | None
    outstanding_balance_inr: int
    created_at: datetime
    updated_at: datetime


class CustomerSearchResponse(CamelModel):
    items: list[CustomerListItem]
    total: int
    page: int
    page_size: int


class CustomerBookingItem(CamelModel):
    id: uuid.UUID
    public_reference: str
    trip_title: str
    batch_code: str
    start_date: date
    end_date: date
    seat_count: int
    status: str
    total_amount_inr: int
    balance_due_inr: int


class CustomerLeadItem(CamelModel):
    id: uuid.UUID
    interested_trip_slug: str | None
    status: str
    lead_score: str
    source_channel: str
    follow_up_on: date | None
    created_at: datetime


class CustomerQuotationItem(CamelModel):
    id: uuid.UUID
    reference: str
    trip_id: uuid.UUID
    trip_title: str
    seat_count: int
    total_inr: int
    valid_until: date
    status: str
    created_at: datetime


class CustomerMessageItem(CamelModel):
    """One message opened by staff or sent by the system; the text itself is never stored."""

    id: uuid.UUID
    channel: str
    status: str
    template_name: str | None = None
    campaign_name: str | None = None
    sent_by: str | None = None
    created_at: datetime
    purpose: str | None = None
    # Automated sends only: Meta's latest signed delivery update.
    delivery_status: str | None = None
    delivery_updated_at: datetime | None = None


class CustomerDetailResponse(CamelModel):
    id: uuid.UUID
    phone: str
    full_name: str
    email: str | None
    tags: list[str]
    notes: str | None
    marketing_consent: bool
    marketing_consent_at: datetime | None
    marketing_consent_source: str | None
    merged_into_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime
    lifetime_captured_paise: int
    lifetime_refunded_paise: int
    lifetime_net_paise: int
    lifetime_net_inr: float
    bookings: list[CustomerBookingItem]
    leads: list[CustomerLeadItem]
    quotations: list[CustomerQuotationItem]
    loyalty_enabled: bool = False
    loyalty_balance: int = 0
    loyalty_tier: str | None = None
    loyalty_entries: list[LoyaltyEntryResponse] = Field(default_factory=list)
    messages: list[CustomerMessageItem] = Field(default_factory=list)


class CustomerUpdateRequest(CamelModel):
    full_name: str | None = Field(default=None, min_length=1, max_length=150)
    email: str | None = Field(default=None, max_length=254)
    tags: list[str] | None = None
    notes: str | None = Field(default=None, max_length=2000)
    marketing_consent: bool | None = None

    _name = field_validator("full_name", mode="before")(_blank_to_none)
    _email = field_validator("email", mode="before")(_blank_to_none)
    _notes = field_validator("notes", mode="before")(_blank_to_none)
    _tags = field_validator("tags", mode="before")(_clean_tags)


class CustomerMergeCandidate(CamelModel):
    id: uuid.UUID
    phone: str
    full_name: str
    email: str | None
    match_reason: str
    created_at: datetime


class CustomerMergeRequest(CamelModel):
    duplicate_id: uuid.UUID
    reason: str = Field(min_length=1, max_length=300)

    @field_validator("reason", mode="before")
    @classmethod
    def _strip_reason(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class CustomerMergeResponse(CamelModel):
    survivor_id: uuid.UUID
    duplicate_id: uuid.UUID
    bookings_moved: int
    leads_moved: int
    quotations_moved: int
    marketing_consent: bool
    tags: list[str]
