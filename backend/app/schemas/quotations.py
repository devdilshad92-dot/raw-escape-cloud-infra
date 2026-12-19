import uuid
from datetime import date, datetime
from typing import Literal, Self

from pydantic import ConfigDict, Field, field_validator, model_validator

from app.core.phone import to_e164
from app.schemas.brochure import BrochureTemplate
from app.schemas.public import CamelModel

QuotationDesign = Literal["SIMPLE"] | BrochureTemplate
MAX_OPTIONS = 4
MAX_INSTALMENTS = 6
QuotationStatusValue = Literal["DRAFT", "SENT", "ACCEPTED", "DECLINED"]


def _blank_to_none(value: object) -> object:
    if isinstance(value, str):
        return value.strip() or None
    return value


def _clean_optional_phone(value: object) -> object:
    if value is None:
        return None
    if not isinstance(value, str):
        return value
    stripped = value.strip()
    if not stripped:
        return None
    e164 = to_e164(stripped)
    if e164 is None:
        raise ValueError("Enter a valid phone number.")
    return e164


class QuotationItemSchema(CamelModel):
    label: str = Field(min_length=1, max_length=120)
    quantity: int = Field(ge=1, le=1000)
    unit_amount_inr: int = Field(ge=0, le=10_000_000)

    @field_validator("label", mode="before")
    @classmethod
    def _clean_label(cls, value: object) -> object:
        return " ".join(value.split()) if isinstance(value, str) else value


class QuotationOptionSchema(CamelModel):
    """One of several packages the customer can choose between."""

    name: str = Field(min_length=1, max_length=60)
    description: str = Field(default="", max_length=240)
    recommended: bool = False
    items: list[QuotationItemSchema] = Field(min_length=1, max_length=50)
    discount_inr: int = Field(default=0, ge=0, le=10_000_000)

    @field_validator("name", "description", mode="before")
    @classmethod
    def _clean_text(cls, value: object) -> object:
        return " ".join(value.split()) if isinstance(value, str) else value


class QuotationInstalmentSchema(CamelModel):
    label: str = Field(min_length=1, max_length=80)
    percent: int = Field(ge=1, le=100)
    due_date: date | None = None

    @field_validator("label", mode="before")
    @classmethod
    def _clean_label(cls, value: object) -> object:
        return " ".join(value.split()) if isinstance(value, str) else value


def _check_options(options: list[QuotationOptionSchema] | None) -> None:
    if not options:
        return
    if len(options) < 2:
        raise ValueError("Add at least two package options, or use the line items only.")
    if len({o.name.casefold() for o in options}) != len(options):
        raise ValueError("Each package option needs its own name.")
    if sum(o.recommended for o in options) > 1:
        raise ValueError("Only one package option can be recommended.")


def _check_schedule(schedule: list[QuotationInstalmentSchema] | None) -> None:
    if not schedule:
        return
    if sum(part.percent for part in schedule) != 100:
        raise ValueError("The payment schedule must add up to 100%.")
    dates = [part.due_date for part in schedule if part.due_date]
    if dates != sorted(dates):
        raise ValueError("List the payments in the order they are due.")


class QuotationCreateRequest(CamelModel):
    model_config = ConfigDict(extra="ignore")

    lead_id: uuid.UUID | None = None
    customer_name: str = Field(min_length=1, max_length=150)
    customer_phone: str | None = Field(default=None, max_length=32)
    trip_id: uuid.UUID
    batch_id: uuid.UUID | None = None
    seat_count: int = Field(ge=1, le=500)
    items: list[QuotationItemSchema] = Field(default_factory=list, max_length=50)
    discount_inr: int = Field(default=0, ge=0, le=10_000_000)
    valid_until: date
    note: str | None = Field(default=None, max_length=500)
    design: QuotationDesign = "SIMPLE"
    options: list[QuotationOptionSchema] = Field(default_factory=list, max_length=MAX_OPTIONS)
    payment_schedule: list[QuotationInstalmentSchema] = Field(
        default_factory=list, max_length=MAX_INSTALMENTS
    )

    _name = field_validator("customer_name", mode="before")(_blank_to_none)
    _phone = field_validator("customer_phone", mode="before")(_clean_optional_phone)
    _note = field_validator("note", mode="before")(_blank_to_none)

    @model_validator(mode="after")
    def _check_offer(self) -> Self:
        if not self.items and not self.options:
            raise ValueError("Add at least one line item.")
        _check_options(self.options)
        _check_schedule(self.payment_schedule)
        return self


class QuotationUpdateRequest(CamelModel):
    model_config = ConfigDict(extra="ignore")

    customer_name: str | None = Field(default=None, min_length=1, max_length=150)
    customer_phone: str | None = Field(default=None, max_length=32)
    trip_id: uuid.UUID | None = None
    batch_id: uuid.UUID | None = None
    seat_count: int | None = Field(default=None, ge=1, le=500)
    items: list[QuotationItemSchema] | None = Field(default=None, min_length=1, max_length=50)
    discount_inr: int | None = Field(default=None, ge=0, le=10_000_000)
    valid_until: date | None = None
    note: str | None = Field(default=None, max_length=500)
    design: QuotationDesign | None = None
    options: list[QuotationOptionSchema] | None = Field(default=None, max_length=MAX_OPTIONS)
    payment_schedule: list[QuotationInstalmentSchema] | None = Field(
        default=None, max_length=MAX_INSTALMENTS
    )

    _name = field_validator("customer_name", mode="before")(_blank_to_none)
    _phone = field_validator("customer_phone", mode="before")(_clean_optional_phone)
    _note = field_validator("note", mode="before")(_blank_to_none)

    @model_validator(mode="after")
    def _check_offer(self) -> Self:
        _check_options(self.options)
        _check_schedule(self.payment_schedule)
        return self


class QuotationStatusUpdateRequest(CamelModel):
    status: QuotationStatusValue
    # Which package the customer took; needed to accept a quotation that has options.
    option_key: str | None = Field(default=None, max_length=4)


class QuotationOptionResponse(QuotationOptionSchema):
    key: str
    total_inr: int


class QuotationVersionResponse(CamelModel):
    revision: int
    issued_at: datetime
    total_inr: int
    valid_until: date
    pdf_size_bytes: int


class QuotationResponse(CamelModel):
    id: uuid.UUID
    reference: str
    lead_id: uuid.UUID | None
    customer_id: uuid.UUID | None
    customer_name: str
    customer_phone: str | None
    trip_id: uuid.UUID
    trip_title: str
    batch_id: uuid.UUID | None
    batch_code: str | None
    batch_start_date: date | None
    batch_end_date: date | None
    seat_count: int
    items: list[QuotationItemSchema]
    discount_inr: int
    total_inr: int
    valid_until: date
    status: QuotationStatusValue
    expired: bool
    note: str | None
    design: QuotationDesign
    options: list[QuotationOptionResponse]
    payment_schedule: list[QuotationInstalmentSchema]
    revision: int
    accepted_option_key: str | None
    accepted_at: datetime | None
    # Issued copies, newest first. A sent quotation with none was sent before copies were kept.
    versions: list[QuotationVersionResponse]
    sent_at: datetime | None
    created_by_admin_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime
