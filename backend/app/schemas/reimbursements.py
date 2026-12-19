"""Pydantic contracts for out-of-pocket staff expense reimbursements."""

import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.schemas.public import CamelModel

ReimbursementMethodValue = Literal["CASH", "UPI", "BANK_TRANSFER"]
ReimbursementStateFilter = Literal["open", "paid", "all"]


class ReimbursementStaffOption(CamelModel):
    id: uuid.UUID
    full_name: str
    role: str


class ReimbursementEntryResponse(CamelModel):
    id: uuid.UUID
    kind: str
    category: str
    batch_id: uuid.UUID | None = None
    batch_code: str | None = None
    trip_title: str | None = None
    amount_paise: int
    entry_date: date
    note: str | None = None
    has_receipt: bool = False
    approval_status: str
    paid_by_admin_id: uuid.UUID
    paid_by_name: str | None = None
    reimbursed_at: datetime | None = None
    reimbursed_by_admin_id: uuid.UUID | None = None
    reimbursed_by_name: str | None = None
    reimbursement_method: str | None = None
    reimbursement_reference: str | None = None
    created_at: datetime


class ReimbursementPersonTotal(CamelModel):
    admin_user_id: uuid.UUID
    full_name: str
    open_count: int = 0
    open_paise: int = 0
    pending_count: int = 0
    pending_paise: int = 0
    paid_count: int = 0
    paid_paise: int = 0


class ReimbursementsListResponse(CamelModel):
    state: ReimbursementStateFilter
    can_manage_all: bool
    totals_by_person: list[ReimbursementPersonTotal] = Field(default_factory=list)
    items: list[ReimbursementEntryResponse] = Field(default_factory=list)


class ReimbursementPayRequest(CamelModel):
    entry_ids: list[uuid.UUID] = Field(min_length=1, max_length=100)
    method: ReimbursementMethodValue
    reference: str | None = Field(default=None, max_length=120)

    @field_validator("reference", mode="before")
    @classmethod
    def _blank_ref_to_none(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value

    @model_validator(mode="after")
    def _unique_ids(self) -> "ReimbursementPayRequest":
        if len(set(self.entry_ids)) != len(self.entry_ids):
            raise ValueError("entryIds must be unique.")
        return self


class ReimbursementPayResponse(CamelModel):
    paid_count: int
    total_paise: int
    paid_by_admin_id: uuid.UUID
    method: ReimbursementMethodValue
    reimbursed_at: datetime
    entry_ids: list[uuid.UUID]
