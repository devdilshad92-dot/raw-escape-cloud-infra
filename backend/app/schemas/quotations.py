import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import ConfigDict, Field, field_validator

from app.core.phone import to_e164
from app.schemas.public import CamelModel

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


class QuotationCreateRequest(CamelModel):
    model_config = ConfigDict(extra="ignore")

    lead_id: uuid.UUID | None = None
    customer_name: str = Field(min_length=1, max_length=150)
    customer_phone: str | None = Field(default=None, max_length=32)
    trip_id: uuid.UUID
    batch_id: uuid.UUID | None = None
    seat_count: int = Field(ge=1, le=500)
    items: list[QuotationItemSchema] = Field(min_length=1, max_length=50)
    discount_inr: int = Field(default=0, ge=0, le=10_000_000)
    valid_until: date
    note: str | None = Field(default=None, max_length=500)

    _name = field_validator("customer_name", mode="before")(_blank_to_none)
    _phone = field_validator("customer_phone", mode="before")(_clean_optional_phone)
    _note = field_validator("note", mode="before")(_blank_to_none)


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

    _name = field_validator("customer_name", mode="before")(_blank_to_none)
    _phone = field_validator("customer_phone", mode="before")(_clean_optional_phone)
    _note = field_validator("note", mode="before")(_blank_to_none)


class QuotationStatusUpdateRequest(CamelModel):
    status: QuotationStatusValue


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
    sent_at: datetime | None
    created_by_admin_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime
