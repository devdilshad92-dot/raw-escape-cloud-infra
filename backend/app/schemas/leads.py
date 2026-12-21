import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import Field, field_validator

from app.core.phone import is_spam_number, to_e164
from app.schemas.public import CamelModel

PublicLeadChannel = Literal["WEBSITE_POPUP", "ENQUIRE_LINK", "SEASON_NOTIFY"]
SocialLeadChannel = Literal["INSTAGRAM", "WHATSAPP", "META_AD"]
LeadChannel = Literal[
    "WEBSITE_POPUP", "ENQUIRE_LINK", "INSTAGRAM", "WHATSAPP", "META_AD", "SEASON_NOTIFY"
]
LeadGroupSizeValue = Literal["1", "2-3", "4-6", "7+"]
LeadScoreValue = Literal["HOT", "WARM", "LOW"]
LeadStatusValue = Literal["NEW", "CONTACTED", "QUALIFIED", "QUOTED", "CONVERTED", "CLOSED"]

_SLUG_PATTERN = r"^[a-z0-9]+(?:-[a-z0-9]+)*$"


def _clean_name(value: object) -> object:
    return " ".join(value.split()) if isinstance(value, str) else value


def _clean_phone(value: object) -> object:
    if not isinstance(value, str):
        return value
    e164 = to_e164(value)
    if e164 is None:
        raise ValueError("Enter a valid mobile number, e.g. 98450 12345 or +44 7911 123456.")
    if is_spam_number(e164):
        raise ValueError("Enter your real WhatsApp number so our team can reach you.")
    return e164


def _blank_to_none(value: object) -> object:
    if isinstance(value, str):
        return value.strip() or None
    return value


class _LeadFields(CamelModel):
    organization: str | None = Field(default=None, min_length=2, max_length=150)
    organization_type: Literal["COLLEGE", "COMPANY"] | None = None
    headcount: int | None = Field(default=None, ge=1, le=500, strict=True)
    _organization = field_validator("organization", mode="before")(_blank_to_none)
    full_name: str = Field(min_length=2, max_length=120)
    phone: str = Field(max_length=32)
    interested_trip_slug: str | None = Field(default=None, max_length=120, pattern=_SLUG_PATTERN)
    preferred_month: int | None = Field(default=None, ge=1, le=12)
    group_size: LeadGroupSizeValue | None = None
    source_page: str | None = Field(default=None, max_length=300)

    _name = field_validator("full_name", mode="before")(_clean_name)
    _phone = field_validator("phone", mode="before")(_clean_phone)
    _blank = field_validator("interested_trip_slug", "source_page", mode="before")(_blank_to_none)


class PublicLeadCreateRequest(_LeadFields):
    source_channel: PublicLeadChannel = "WEBSITE_POPUP"
    # The /enquire link's `?source=` (instagram, whatsapp, meta_ad) when it came from a campaign.
    campaign_source: Literal["instagram", "whatsapp", "meta_ad"] | None = None


class SocialLeadWebhookRequest(_LeadFields):
    source_channel: SocialLeadChannel


class LeadReceivedResponse(CamelModel):
    received: bool = True


class AdminLeadResponse(CamelModel):
    organization: str | None = None
    organization_id: uuid.UUID | None = None
    organization_type: str | None = None
    headcount: int | None = None
    id: uuid.UUID
    full_name: str
    phone: str
    interested_trip_slug: str | None
    preferred_month: int | None
    group_size: str | None
    source_channel: LeadChannel
    source_page: str | None
    lead_score: LeadScoreValue
    status: LeadStatusValue
    agent_notes: str | None
    assignee_admin_id: uuid.UUID | None = None
    assignee_name: str | None = None
    follow_up_on: date | None = None
    next_action: str | None = None
    lost_reason: str | None = None
    customer_id: uuid.UUID | None = None
    google_sheet_synced_at: datetime | None
    created_at: datetime
    updated_at: datetime


class AdminLeadSearchRequest(CamelModel):
    """Lead filters sent in the body, so typed names and phones stay out of access logs."""

    source_channel: LeadChannel | None = None
    score: LeadScoreValue | None = None
    status: LeadStatusValue | None = None
    search: str | None = Field(default=None, max_length=120)
    assignee: str | None = Field(default=None, max_length=64)
    follow_up: Literal["overdue", "today", "week"] | None = None


class AdminLeadUpdateRequest(CamelModel):
    status: LeadStatusValue | None = None
    # Send null or "" to clear.
    agent_notes: str | None = Field(default=None, max_length=2000)
    assignee_admin_id: uuid.UUID | None = None
    follow_up_on: date | None = None
    # Send null or "" to clear.
    next_action: str | None = Field(default=None, max_length=200)
    lost_reason: str | None = Field(default=None, max_length=200)

    _notes = field_validator("agent_notes", "lost_reason", "next_action", mode="before")(
        _blank_to_none
    )
