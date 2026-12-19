"""Pydantic schemas for vendors, vendor bills, vendor payments, and statements."""

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import Field, field_validator

from app.schemas.public import CamelModel

VendorCategoryLiteral = Literal[
    "TRANSPORT", "STAY", "FOOD", "GUIDE", "GEAR", "PERMIT", "OTHER"
]
VendorPaymentMethodLiteral = Literal["CASH", "UPI", "BANK_TRANSFER"]


def _blank_to_none(value: object) -> object:
    if isinstance(value, str):
        return value.strip() or None
    return value


class VendorCreateRequest(CamelModel):
    name: str = Field(min_length=2, max_length=150)
    category: VendorCategoryLiteral
    contact_name: str | None = Field(default=None, max_length=150)
    phone: str | None = Field(default=None, max_length=16)
    payment_details: str | None = Field(default=None, max_length=300)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("name", mode="before")
    @classmethod
    def _strip_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("contact_name", "phone", "payment_details", "notes", mode="before")
    @classmethod
    def _clean_optional(cls, value: object) -> object:
        return _blank_to_none(value)


class VendorUpdateRequest(CamelModel):
    name: str | None = Field(default=None, min_length=2, max_length=150)
    category: VendorCategoryLiteral | None = None
    contact_name: str | None = Field(default=None, max_length=150)
    phone: str | None = Field(default=None, max_length=16)
    payment_details: str | None = Field(default=None, max_length=300)
    notes: str | None = Field(default=None, max_length=2000)
    is_active: bool | None = None

    @field_validator("name", mode="before")
    @classmethod
    def _strip_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("contact_name", "phone", "payment_details", "notes", mode="before")
    @classmethod
    def _clean_optional(cls, value: object) -> object:
        return _blank_to_none(value)


class VendorDirectoryItem(CamelModel):
    """Minimal vendor contact view exposed to operations for logistics (no payment details)."""

    id: uuid.UUID
    name: str
    category: str
    contact_name: str | None = None
    phone: str | None = None


class VendorSummaryResponse(CamelModel):
    id: uuid.UUID
    name: str
    category: str
    contact_name: str | None = None
    phone: str | None = None
    payment_details: str | None = None
    notes: str | None = None
    is_active: bool
    billed_paise: int = 0
    paid_paise: int = 0
    outstanding_paise: int = 0
    overdue_paise: int = 0
    created_at: datetime
    updated_at: datetime


class VendorPaymentCreateRequest(CamelModel):
    amount_inr: Decimal = Field(gt=0, le=Decimal("10000000"), max_digits=10, decimal_places=2)
    method: VendorPaymentMethodLiteral
    reference: str | None = Field(default=None, max_length=120)
    paid_on: date | None = None

    @field_validator("reference", mode="before")
    @classmethod
    def _clean_ref(cls, value: object) -> object:
        return _blank_to_none(value)


class VendorPaymentVoidRequest(CamelModel):
    reason: str = Field(min_length=3, max_length=300)

    @field_validator("reason", mode="before")
    @classmethod
    def _strip_reason(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class VendorPaymentResponse(CamelModel):
    id: uuid.UUID
    bill_id: uuid.UUID
    amount_paise: int
    method: str
    reference: str | None = None
    paid_on: date
    idempotency_key: str
    created_by_admin_id: uuid.UUID | None = None
    created_at: datetime
    voided_at: datetime | None = None
    voided_by_admin_id: uuid.UUID | None = None
    void_reason: str | None = None


class VendorBillCreateRequest(CamelModel):
    batch_id: uuid.UUID | None = None
    bill_number: str | None = Field(default=None, max_length=60)
    description: str = Field(min_length=2, max_length=200)
    amount_inr: Decimal = Field(gt=0, le=Decimal("10000000"), max_digits=10, decimal_places=2)
    bill_date: date | None = None
    due_date: date | None = None

    @field_validator("description", mode="before")
    @classmethod
    def _strip_desc(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("bill_number", mode="before")
    @classmethod
    def _clean_bill_number(cls, value: object) -> object:
        return _blank_to_none(value)


class VendorBillUpdateRequest(CamelModel):
    batch_id: uuid.UUID | None = None
    bill_number: str | None = Field(default=None, max_length=60)
    description: str | None = Field(default=None, min_length=2, max_length=200)
    amount_inr: Decimal | None = Field(
        default=None, gt=0, le=Decimal("10000000"), max_digits=10, decimal_places=2
    )
    bill_date: date | None = None
    due_date: date | None = None

    @field_validator("description", mode="before")
    @classmethod
    def _strip_desc(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("bill_number", mode="before")
    @classmethod
    def _clean_bill_number(cls, value: object) -> object:
        return _blank_to_none(value)


class VendorBillResponse(CamelModel):
    id: uuid.UUID
    vendor_id: uuid.UUID
    batch_id: uuid.UUID | None = None
    bill_number: str | None = None
    description: str
    amount_paise: int
    paid_paise: int = 0
    outstanding_paise: int = 0
    bill_date: date
    due_date: date | None = None
    finance_entry_id: uuid.UUID | None = None
    created_by_admin_id: uuid.UUID | None = None
    cancelled_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    payments: list[VendorPaymentResponse] = Field(default_factory=list)


class VendorDetailResponse(VendorSummaryResponse):
    bills: list[VendorBillResponse] = Field(default_factory=list)


class VendorStatementRow(CamelModel):
    entry_date: date
    entry_type: Literal["BILL", "PAYMENT"]
    reference: str | None = None
    description: str
    bill_paise: int = 0
    payment_paise: int = 0
    running_balance_paise: int


class VendorStatementResponse(CamelModel):
    vendor_id: uuid.UUID
    vendor_name: str
    from_date: date | None = None
    to_date: date
    opening_balance_paise: int
    closing_balance_paise: int
    rows: list[VendorStatementRow] = Field(default_factory=list)
