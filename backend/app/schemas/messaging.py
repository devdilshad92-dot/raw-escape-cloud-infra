import re
import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.schemas.public import CamelModel

ALLOWED_PLACEHOLDERS = ("name", "trip", "date", "reference", "balance")
# Campaigns go to customers, not bookings: only their name and the opt-out link are known.
CAMPAIGN_PLACEHOLDERS = ("name", "link")
_PLACEHOLDER_RE = re.compile(r"\{\{\s*([a-zA-Z0-9_]+)\s*\}\}")

FollowUpPurposeLiteral = Literal[
    "ABANDONED_CHECKOUT",
    "REVIEW_REQUEST",
    "INACTIVE_CUSTOMER",
    "QUOTE_EXPIRING",
    "BALANCE_REMINDER",
    "ROSTER_REMINDER",
    "DEPARTURE_UPDATE",
]
_BOOKING_PURPOSES = (
    "ABANDONED_CHECKOUT",
    "REVIEW_REQUEST",
    "BALANCE_REMINDER",
    "ROSTER_REMINDER",
    "DEPARTURE_UPDATE",
)
MessageTemplateKindLiteral = Literal["BOOKING", "BALANCE", "DEPARTURE", "FOLLOW_UP", "CAMPAIGN"]
MessageChannelLiteral = Literal["WHATSAPP_MANUAL", "WHATSAPP_API"]
MessageStatusLiteral = Literal["OPENED", "SENT", "FAILED", "SKIPPED"]
CampaignStatusLiteral = Literal["DRAFT", "ACTIVE", "DONE"]


def extract_placeholders(body: str) -> set[str]:
    return set(_PLACEHOLDER_RE.findall(body))


def validate_template_body(kind: str, body: str) -> None:
    found = extract_placeholders(body)
    known = CAMPAIGN_PLACEHOLDERS if kind == "CAMPAIGN" else ALLOWED_PLACEHOLDERS
    unknown = sorted(found - set(known))
    if unknown:
        allowed = ", ".join(f"{{{{{p}}}}}" for p in known)
        bad = ", ".join(f"{{{{{p}}}}}" for p in unknown)
        raise ValueError(f"These cannot be filled in: {bad}. Use only {allowed}.")
    if kind == "CAMPAIGN" and "link" not in found:
        raise ValueError("Campaign templates must include the {{link}} opt-out placeholder.")


class MessageTemplateCreateRequest(CamelModel):
    name: str = Field(min_length=1, max_length=120)
    kind: MessageTemplateKindLiteral
    body: str = Field(min_length=1, max_length=1000)
    language: Literal["en", "ml"] = "en"
    is_active: bool = True

    @field_validator("name", "body", mode="before")
    @classmethod
    def strip_text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def check_body(self) -> "MessageTemplateCreateRequest":
        validate_template_body(self.kind, self.body)
        return self


class MessageTemplateUpdateRequest(CamelModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    kind: MessageTemplateKindLiteral | None = None
    body: str | None = Field(default=None, min_length=1, max_length=1000)
    language: Literal["en", "ml"] | None = None
    is_active: bool | None = None

    @field_validator("name", "body", mode="before")
    @classmethod
    def strip_text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def reject_null_required(self) -> "MessageTemplateUpdateRequest":
        for field in ("name", "kind", "body", "language", "is_active"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null.")
        return self


class MessageTemplateResponse(CamelModel):
    id: uuid.UUID
    name: str
    kind: str
    body: str
    language: str = "en"
    is_active: bool
    created_at: datetime
    updated_at: datetime


class MessageLogCreateRequest(CamelModel):
    customer_id: uuid.UUID | None = None
    booking_id: uuid.UUID | None = None
    lead_id: uuid.UUID | None = None
    template_id: uuid.UUID | None = None
    campaign_id: uuid.UUID | None = None
    # Set when the message is a follow-up; the server then checks consent for it.
    purpose: FollowUpPurposeLiteral | None = None

    @model_validator(mode="after")
    def check_recipient(self) -> "MessageLogCreateRequest":
        if self.purpose is not None:
            if self.campaign_id is not None:
                raise ValueError("A campaign message is not a follow-up.")
            if self.purpose in _BOOKING_PURPOSES and self.booking_id is None:
                raise ValueError("This follow-up is linked to its booking.")
            if self.purpose == "INACTIVE_CUSTOMER" and (
                self.customer_id is None or self.booking_id is not None or self.lead_id is not None
            ):
                # Consent is checked on the customer, so nothing else may stand in for them.
                raise ValueError("This follow-up is linked to the customer only.")
        if self.campaign_id is not None:
            if self.customer_id is None:
                raise ValueError("customerId is required for a campaign message.")
            if self.booking_id is not None or self.lead_id is not None:
                # Consent is checked on the customer, so nothing else may stand in for them.
                raise ValueError("A campaign message is linked to the customer only.")
        elif not (self.customer_id or self.booking_id or self.lead_id):
            raise ValueError("Say who the message is for.")
        return self


class MessageLogResponse(CamelModel):
    id: uuid.UUID
    customer_id: uuid.UUID | None = None
    booking_id: uuid.UUID | None = None
    lead_id: uuid.UUID | None = None
    template_id: uuid.UUID | None = None
    campaign_id: uuid.UUID | None = None
    channel: str
    status: str
    purpose: str | None = None
    created_by: uuid.UUID | None = None
    created_at: datetime


class CampaignSegmentSchema(CamelModel):
    tags: list[str] = Field(default_factory=list, max_length=20)
    last_trip_before: date | None = None
    last_trip_after: date | None = None
    trip_ids: list[uuid.UUID] = Field(default_factory=list, max_length=100)
    min_completed_trips: int | None = Field(default=None, ge=0, le=1000)

    @field_validator("tags", mode="before")
    @classmethod
    def clean_tags(cls, value: object) -> object:
        if value is None:
            return []
        if not isinstance(value, list):
            raise ValueError("tags must be a list.")
        return [str(t).strip() for t in value if str(t).strip()]


class CampaignCreateRequest(CamelModel):
    name: str = Field(min_length=1, max_length=160)
    segment: CampaignSegmentSchema = Field(default_factory=CampaignSegmentSchema)
    template_id: uuid.UUID
    status: CampaignStatusLiteral = "DRAFT"

    @field_validator("name", mode="before")
    @classmethod
    def strip_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class CampaignUpdateRequest(CamelModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    segment: CampaignSegmentSchema | None = None
    template_id: uuid.UUID | None = None
    status: CampaignStatusLiteral | None = None

    @field_validator("name", mode="before")
    @classmethod
    def strip_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def reject_null_required(self) -> "CampaignUpdateRequest":
        for field in ("name", "segment", "template_id", "status"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null.")
        return self


class CampaignResponse(CamelModel):
    id: uuid.UUID
    name: str
    segment: CampaignSegmentSchema
    template_id: uuid.UUID | None = None
    status: str
    recipient_count: int = 0
    opened_count: int = 0
    created_by: uuid.UUID | None = None
    created_at: datetime
    updated_at: datetime


class CampaignPreviewRequest(CamelModel):
    segment: CampaignSegmentSchema = Field(default_factory=CampaignSegmentSchema)


class CampaignPreviewResponse(CamelModel):
    count: int


class CampaignRecipientItem(CamelModel):
    customer_id: uuid.UUID
    full_name: str
    phone: str
    tags: list[str]
    trips_completed: int
    last_trip_date: date | None = None
    opened: bool
    opened_at: datetime | None = None
    opt_out_url: str


class CampaignRecipientsResponse(CamelModel):
    items: list[CampaignRecipientItem]
    total: int
    opened_total: int
    page: int
    page_size: int


class MarketingOptOutRequest(CamelModel):
    token: str = Field(min_length=1, max_length=2048)


class MarketingOptOutResponse(CamelModel):
    opted_out: bool
    message: str
