"""Pydantic schemas for expense approvals, receivables aging, and payment reconciliation."""

import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.schemas.public import CamelModel


class FinanceEntryDecisionRequest(CamelModel):
    decision: Literal["APPROVED", "REJECTED"]
    note: str | None = Field(default=None, max_length=300)

    @field_validator("note", mode="before")
    @classmethod
    def _clean_note(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value

    @model_validator(mode="after")
    def _require_note_on_reject(self) -> "FinanceEntryDecisionRequest":
        if self.decision == "REJECTED" and not self.note:
            raise ValueError("A note is required when rejecting an expense.")
        return self


ReceivableBucketName = Literal["overdue", "0-3", "4-7", "8-30", "later"]


class ReceivableBucketSummary(CamelModel):
    bucket: ReceivableBucketName
    count: int
    total_balance_paise: int


class ReceivableRow(CamelModel):
    booking_id: uuid.UUID
    reference: str
    lead_name: str
    phone: str
    trip_title: str
    batch_code: str
    start_date: date
    days_to_departure: int
    bucket: ReceivableBucketName
    total_paise: int
    paid_paise: int
    balance_paise: int
    # From the agreed payment schedule, when it is in good order; otherwise empty.
    next_due_on: date | None = None
    next_due_paise: int = 0
    overdue_paise: int = 0


class ReceivablesResponse(CamelModel):
    as_of_date: date
    total_balance_paise: int
    buckets: list[ReceivableBucketSummary] = Field(default_factory=list)
    rows: list[ReceivableRow] = Field(default_factory=list)


class ReconciliationRow(CamelModel):
    payment_id: uuid.UUID
    booking_id: uuid.UUID
    booking_reference: str
    booking_status: str
    provider: str
    provider_order_id: str
    provider_payment_id: str | None = None
    amount_paise: int
    captured_at: datetime | None = None
    reconciled_at: datetime | None = None
    reconciled_by_admin_id: uuid.UUID | None = None
    settlement_reference: str | None = None
    failure_reason: str | None = None
    # Computed internal consistency flags (no external Razorpay call is made).
    amount_mismatch: bool = False
    missing_provider_id: bool = False
    booking_not_confirmed: bool = False
    has_failure_reason: bool = False


class ReconciliationListResponse(CamelModel):
    provider_checked: bool = False
    rows: list[ReconciliationRow] = Field(default_factory=list)


class ReconciliationMarkRequest(CamelModel):
    payment_ids: list[uuid.UUID] = Field(min_length=1, max_length=200)
    settlement_reference: str | None = Field(default=None, max_length=120)
    reconciled: bool

    @field_validator("settlement_reference", mode="before")
    @classmethod
    def _clean_ref(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value


class ReconciliationMarkResponse(CamelModel):
    updated: int
    provider_checked: bool = False


class WebhookEventSummary(CamelModel):
    """Non-sensitive summary of one stored payment webhook delivery."""

    id: uuid.UUID
    provider: str
    event_type: str
    status: str
    received_at: datetime
    event_id_suffix: str


class WebhookHistoryResponse(CamelModel):
    """Paginated webhook delivery history with no payloads or customer data."""

    last_received_at: datetime | None = None
    total: int
    page: int
    page_size: int
    items: list[WebhookEventSummary] = Field(default_factory=list)
