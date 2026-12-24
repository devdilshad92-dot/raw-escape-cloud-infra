"""Schemas for bulk Excel/CSV booking imports and roster parsing."""

from __future__ import annotations

import uuid
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.core.phone import to_e164
from app.schemas.public import CamelModel

PaymentMethodValue = Literal["UPI_DIRECT", "BANK_TRANSFER", "CASH"]

_PAYMENT_METHOD_MAP: dict[str, PaymentMethodValue] = {
    "upi": "UPI_DIRECT",
    "upi direct": "UPI_DIRECT",
    "upi_direct": "UPI_DIRECT",
    "bank": "BANK_TRANSFER",
    "bank transfer": "BANK_TRANSFER",
    "bank_transfer": "BANK_TRANSFER",
    "cash": "CASH",
}


def normalize_payment_method(raw: str | None) -> PaymentMethodValue | None:
    """Normalize accepted payment method aliases to the canonical enum value."""
    if raw is None:
        return "UPI_DIRECT"
    cleaned = " ".join(raw.strip().lower().replace("-", " ").replace("_", " ").split())
    if not cleaned:
        return "UPI_DIRECT"
    return _PAYMENT_METHOD_MAP.get(cleaned)


class BulkImportRow(CamelModel):
    """One validated booking row to be created as its own booking."""

    row_number: int = Field(ge=1)
    lead_name: str = Field(min_length=2, max_length=150)
    phone: str = Field(min_length=7, max_length=32)
    email: str = Field(default="", max_length=255)
    seats: int = Field(default=1, ge=1, le=500)
    pickup_point: str = Field(default="", max_length=150)
    amount_paid_inr: int = Field(default=0, ge=0)
    payment_method: PaymentMethodValue = "UPI_DIRECT"
    notes: str = Field(default="", max_length=500)
    traveller_names: list[str] = Field(default_factory=list)

    @field_validator("lead_name", "pickup_point", "notes", mode="before")
    @classmethod
    def clean_text(cls, value: object) -> object:
        if isinstance(value, str):
            return " ".join(value.split())
        return "" if value is None else value

    @field_validator("email", mode="before")
    @classmethod
    def clean_email(cls, value: object) -> object:
        if value is None:
            return ""
        if isinstance(value, str):
            return value.strip().lower()
        return value

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        if not value:
            return ""
        local, sep, domain = value.partition("@")
        if not sep or not local or "." not in domain:
            raise ValueError("Enter a valid email address.")
        return value

    @field_validator("phone", mode="before")
    @classmethod
    def normalize_phone(cls, value: object) -> str:
        if not isinstance(value, str):
            value = "" if value is None else str(value)
        normalized = to_e164(value)
        if normalized is None:
            raise ValueError("Enter a valid phone number.")
        return normalized

    @field_validator("payment_method", mode="before")
    @classmethod
    def parse_payment_method(cls, value: object) -> PaymentMethodValue:
        if value is None:
            return "UPI_DIRECT"
        parsed = normalize_payment_method(str(value))
        if parsed is None:
            raise ValueError("Payment method must be UPI, Bank Transfer, or Cash.")
        return parsed

    @field_validator("traveller_names", mode="before")
    @classmethod
    def clean_traveller_names(cls, value: object) -> list[str]:
        if value is None:
            return []
        if isinstance(value, list):
            return [" ".join(str(item).split()) for item in value if str(item).strip()]
        return value  # type: ignore[return-value]

    @model_validator(mode="after")
    def validate_travellers(self) -> BulkImportRow:
        if len(self.traveller_names) > max(0, self.seats - 1):
            raise ValueError(
                f"Traveller names ({len(self.traveller_names)}) cannot exceed seats - 1 "
                f"({max(0, self.seats - 1)})."
            )
        for idx, name in enumerate(self.traveller_names, start=1):
            if len(name) < 2 or len(name) > 150:
                raise ValueError(f"Co-traveller {idx} name must be between 2 and 150 characters.")
        return self


class BulkImportRowError(CamelModel):
    field: str
    message: str


class BulkImportPreviewRow(CamelModel):
    row_number: int
    lead_name: str
    phone: str
    email: str = ""
    seats: int = 1
    pickup_point: str = ""
    amount_paid_inr: int = 0
    payment_method: str = "UPI_DIRECT"
    notes: str = ""
    traveller_names: list[str] = Field(default_factory=list)
    errors: list[BulkImportRowError] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class BulkImportPreview(CamelModel):
    batch_id: uuid.UUID
    batch_code: str
    batch_status: str
    batch_open: bool
    total_rows: int
    valid_rows: int
    error_rows: int
    total_seats: int
    seats_left: int
    fits_capacity: bool
    has_warnings: bool
    content_hash: str
    rows: list[BulkImportPreviewRow]


class BulkImportCommitRequest(CamelModel):
    batch_id: uuid.UUID
    content_hash: str = Field(min_length=64, max_length=64)
    rows: list[BulkImportRow] = Field(min_length=1, max_length=1000)
    confirm_duplicates: bool = False

    @model_validator(mode="after")
    def _unique_row_numbers(self) -> BulkImportCommitRequest:
        numbers = [row.row_number for row in self.rows]
        if len(set(numbers)) != len(numbers):
            raise ValueError("Each row number may appear only once.")
        return self


class BulkImportCreatedItem(CamelModel):
    row_number: int
    booking_id: uuid.UUID
    public_reference: str
    seat_count: int


class BulkImportResult(CamelModel):
    replayed: bool
    created: list[BulkImportCreatedItem]
    total_seats: int


class RosterParseError(CamelModel):
    row_number: int
    message: str


class RosterParseResponse(CamelModel):
    names: list[str]
    errors: list[RosterParseError]
