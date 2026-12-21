import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import ConfigDict, Field, field_validator
from pydantic.alias_generators import to_camel

from app.core.clock import today_ist
from app.core.phone import to_e164
from app.schemas.public import CamelModel

InvitationStatus = Literal["PENDING", "COMPLETED", "REVOKED", "EXPIRED"]
InvitationCreatedVia = Literal["STAFF", "COORDINATOR"]

_STRICT_CAMEL = ConfigDict(
    populate_by_name=True,
    alias_generator=to_camel,
    from_attributes=True,
    extra="forbid",
)


def _blank_to_none(value: object) -> object:
    if isinstance(value, str):
        return value.strip() or None
    return value


def _clean_name(value: object) -> object:
    if isinstance(value, str):
        return " ".join(value.split())
    return value


def _strip_keep_empty(value: object) -> object:
    if isinstance(value, str):
        return value.strip()
    return value


def _clean_optional_phone(value: object) -> object:
    if not isinstance(value, str):
        return value
    stripped = value.strip()
    if not stripped:
        return None
    if "•" in stripped or "*" in stripped:
        return stripped
    e164 = to_e164(stripped)
    if e164 is None:
        raise ValueError("Enter a valid mobile number, e.g. 98450 12345 or +44 7911 123456.")
    return e164


class InvitationCreateRequest(CamelModel):
    """Create one or more single-participant invitation links for a group booking."""

    model_config = _STRICT_CAMEL

    count: int = Field(ge=1, le=500)
    expires_in_days: int = Field(default=7, ge=1, le=30)
    labels: list[str] = Field(default_factory=list, max_length=500)

    @field_validator("labels", mode="before")
    @classmethod
    def normalize_labels(cls, value: object) -> object:
        if value is None:
            return []
        if not isinstance(value, list):
            raise ValueError("Labels must be a list of strings.")
        cleaned: list[str] = []
        for item in value:
            if not isinstance(item, str):
                raise ValueError("Each label must be a string.")
            text = item.strip()
            if len(text) > 80:
                raise ValueError("Each label must be 80 characters or fewer.")
            cleaned.append(text)
        return cleaned


class InvitationCreatedItem(CamelModel):
    """Newly created invitation returned once with its raw URL token."""

    id: uuid.UUID
    label: str | None = None
    expires_at: datetime
    url_token: str


class InvitationCreateResponse(CamelModel):
    """Batch creation response including updated open slot count."""

    items: list[InvitationCreatedItem]
    open_slots_after: int


class InvitationListItem(CamelModel):
    """Staff and coordinator view of an invitation row."""

    id: uuid.UUID
    label: str | None = None
    status: InvitationStatus
    created_via: InvitationCreatedVia
    expires_at: datetime
    completed_at: datetime | None = None
    last_opened_at: datetime | None = None
    opened: bool
    traveler_name: str | None = None


class InvitationResolveRequest(CamelModel):
    """Participant request body carrying the private link token (never in URL)."""

    model_config = _STRICT_CAMEL

    token: str = Field(min_length=16, max_length=256)

    @field_validator("token", mode="before")
    @classmethod
    def strip_token(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class InvitationCompleteRequest(CamelModel):
    """Self-service participant details (never accepts ID numbers or photos)."""

    model_config = _STRICT_CAMEL

    full_name: str = Field(min_length=2, max_length=150)
    dob: date | None = None
    gender: str | None = Field(default=None, max_length=32)
    phone: str | None = Field(default=None, max_length=32)
    emergency_contact_name: str | None = Field(default=None, max_length=150)
    emergency_contact_phone: str | None = Field(default=None, max_length=32)
    emergency_contact_relationship: str | None = Field(default=None, max_length=40)
    medical_notes: str | None = Field(default=None, max_length=500)

    _full_name = field_validator("full_name", mode="before")(_clean_name)
    _gender = field_validator("gender", mode="before")(_blank_to_none)
    _phone = field_validator("phone", mode="before")(_clean_optional_phone)
    _ec_name = field_validator("emergency_contact_name", mode="before")(_blank_to_none)
    _ec_phone = field_validator("emergency_contact_phone", mode="before")(_clean_optional_phone)
    _ec_rel = field_validator("emergency_contact_relationship", mode="before")(_blank_to_none)
    _medical = field_validator("medical_notes", mode="before")(_strip_keep_empty)

    @field_validator("dob")
    @classmethod
    def validate_dob(cls, value: date | None) -> date | None:
        if value is None:
            return None
        if value < date(1920, 1, 1):
            raise ValueError("Date of birth cannot be before 1920.")
        if value > today_ist():
            raise ValueError("Date of birth cannot be in the future.")
        return value


class InvitationCompleteBody(InvitationCompleteRequest):
    """Participant submission payload combining the link token and own details."""

    token: str = Field(min_length=16, max_length=256)

    @field_validator("token", mode="before")
    @classmethod
    def strip_token(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class InvitationMyDetails(CamelModel):
    """The participant's own submitted fields, with phone numbers masked except last 4."""

    full_name: str
    dob: date | None = None
    gender: str | None = None
    phone: str | None = None
    emergency_contact_name: str | None = None
    emergency_contact_phone: str | None = None
    emergency_contact_relationship: str | None = None
    has_medical_notes: bool = False


class InvitationPublicResponse(CamelModel):
    """Minimal participant-safe view; never exposes other travellers or lead contact info."""

    trip_title: str
    batch_code: str
    start_date: date
    end_date: date
    organizer_first_name: str
    label: str | None = None
    completed: bool
    my_details: InvitationMyDetails | None = None


class GroupProgressResponse(CamelModel):
    """Aggregated onboarding and financial progress for a group booking."""

    seats: int
    named: int
    invited: int
    invitation_pending: int
    invitation_completed: int
    invitation_expired: int
    invitation_revoked: int
    waivers_signed: int
    emergency_contacts: int
    id_photos: int
    checked_in: int
    missing_details: int
    total_amount_inr: int
    paid_amount_inr: int
    balance_due_inr: int
