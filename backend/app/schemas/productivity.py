"""Pydantic v2 contracts for booking actions, notes, timeline, tasks, and notifications."""

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.schemas.public import CamelModel

# --- Booking actions ---


class BookingTransferRequest(CamelModel):
    target_batch_id: uuid.UUID
    reason: str = Field(min_length=3, max_length=200)

    @field_validator("reason", mode="before")
    @classmethod
    def _strip_reason(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class BookingNoShowRequest(CamelModel):
    traveler_id: uuid.UUID
    no_show: bool


class OfflineRefundRequest(CamelModel):
    amount_inr: Decimal = Field(gt=0, le=Decimal("10000000"), max_digits=10, decimal_places=2)
    method: Literal["CASH", "UPI", "BANK_TRANSFER"]
    reference: str | None = Field(default=None, max_length=120)
    reason: str = Field(min_length=3, max_length=255)
    # Omit to refund the trip payments (offline ones first); set to refund one payment only,
    # such as a gear payment.
    payment_id: uuid.UUID | None = None
    # The travellers are still coming: even a refund of everything paid keeps their seats.
    keep_seats: bool = False
    # Return money for this cancellation: capped at what it still owes, and the rest of the
    # group keeps its seats.
    cancellation_id: uuid.UUID | None = None

    @field_validator("reference", mode="before")
    @classmethod
    def _blank_ref_to_none(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value

    @field_validator("reason", mode="before")
    @classmethod
    def _strip_reason(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class OfflineRefundResponse(CamelModel):
    booking_id: uuid.UUID
    booking_status: str
    refunded_paise: int
    refund_ids: list[uuid.UUID] = Field(default_factory=list)
    idempotent_replay: bool = False


class BookingBulkActionRequest(CamelModel):
    action: Literal["check_in", "permit_taken", "permit_pending"]
    booking_ids: list[uuid.UUID] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def _unique_ids(self) -> "BookingBulkActionRequest":
        if len(set(self.booking_ids)) != len(self.booking_ids):
            raise ValueError("bookingIds must be unique.")
        return self


class BookingBulkItemResult(CamelModel):
    id: uuid.UUID
    ok: bool
    error: str | None = None


class BookingBulkActionResponse(CamelModel):
    results: list[BookingBulkItemResult]


class BookingNoteCreateRequest(CamelModel):
    body: str = Field(min_length=1, max_length=1000)

    @field_validator("body", mode="before")
    @classmethod
    def _strip_body(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class BookingNoteResponse(CamelModel):
    id: uuid.UUID
    booking_id: uuid.UUID
    author_admin_id: uuid.UUID | None = None
    author_name: str | None = None
    body: str
    created_at: datetime


class BookingTimelineEntry(CamelModel):
    at: datetime
    kind: str
    title: str
    actor: str | None = None


class BookingPaymentLine(CamelModel):
    id: uuid.UUID
    purpose: str
    provider: str
    amount_paise: int
    captured_at: datetime
    is_offline: bool = False
    has_proof: bool = False


class BookingRefundLine(CamelModel):
    id: uuid.UUID
    status: str
    offline: bool
    # None for trek leaders, who may not see refund amounts.
    amount_paise: int | None = None
    at: datetime


class BookingPaymentsResponse(CamelModel):
    payments: list[BookingPaymentLine]
    refunds: list[BookingRefundLine]
    offline_refundable_paise: int = 0


# --- Staff tasks ---


TaskStatusValue = Literal["OPEN", "IN_PROGRESS", "DONE"]
TaskPriorityValue = Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]


class StaffTaskCreateRequest(CamelModel):
    title: str = Field(min_length=1, max_length=160)
    details: str | None = Field(default=None, max_length=4000)
    priority: TaskPriorityValue = "MEDIUM"
    due_date: date | None = None
    assignee_admin_id: uuid.UUID | None = None
    batch_id: uuid.UUID | None = None
    booking_id: uuid.UUID | None = None

    @field_validator("title", mode="before")
    @classmethod
    def _strip_title(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("details", mode="before")
    @classmethod
    def _blank_details_to_none(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value


class StaffTaskUpdateRequest(CamelModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    details: str | None = Field(default=None, max_length=4000)
    status: TaskStatusValue | None = None
    priority: TaskPriorityValue | None = None
    due_date: date | None = None
    assignee_admin_id: uuid.UUID | None = None

    @field_validator("title", mode="before")
    @classmethod
    def _strip_title(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("details", mode="before")
    @classmethod
    def _blank_details_to_none(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value


class StaffTaskResponse(CamelModel):
    id: uuid.UUID
    title: str
    details: str | None = None
    status: str
    priority: str
    due_date: date | None = None
    assignee_admin_id: uuid.UUID | None = None
    assignee_name: str | None = None
    created_by_admin_id: uuid.UUID | None = None
    created_by_name: str | None = None
    batch_id: uuid.UUID | None = None
    booking_id: uuid.UUID | None = None
    completed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class TaskAssigneeOption(CamelModel):
    id: uuid.UUID
    full_name: str
    role: str


# --- Notifications ---


class AdminNotificationResponse(CamelModel):
    id: uuid.UUID
    kind: str
    title: str
    tab: str
    batch_id: uuid.UUID | None = None
    task_id: uuid.UUID | None = None
    read_at: datetime | None = None
    created_at: datetime


class AdminNotificationsListResponse(CamelModel):
    unread: int
    items: list[AdminNotificationResponse]


class AdminNotificationsReadRequest(CamelModel):
    ids: list[uuid.UUID] | None = Field(default=None, max_length=100)
    all: bool = False

    @model_validator(mode="after")
    def _require_target(self) -> "AdminNotificationsReadRequest":
        if not self.all and not self.ids:
            raise ValueError("Provide ids or set all=true.")
        return self


class AdminNotificationsReadResponse(CamelModel):
    unread: int
