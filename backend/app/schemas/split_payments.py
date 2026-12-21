"""Schemas for per-traveller split payment shares and staff collections."""

import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.schemas.public import CamelModel

SplitPaymentMethod = Literal["CASH", "UPI_DIRECT", "BANK_TRANSFER", "UPI"]


class SplitAllocationIn(CamelModel):
    """Explicit amount collected against one active booking share."""

    share_id: uuid.UUID
    amount_inr: int = Field(gt=0)


class SplitCollectionRequest(CamelModel):
    """Record one offline payment allocated across shares or spread evenly."""

    method: SplitPaymentMethod
    payer_label: str = Field(min_length=2, max_length=150)
    reference: str | None = Field(default=None, max_length=120)
    note: str | None = Field(default=None, max_length=300)
    allocations: list[SplitAllocationIn] | None = Field(default=None, max_length=500)
    spread_amount_inr: int | None = Field(default=None, gt=0)

    @field_validator("payer_label", mode="before")
    @classmethod
    def strip_payer_label(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("reference", "note")
    @classmethod
    def blank_is_none(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip() or None

    @model_validator(mode="after")
    def validate_allocation_mode(self) -> "SplitCollectionRequest":
        has_allocs = self.allocations is not None
        has_spread = self.spread_amount_inr is not None
        if has_allocs == has_spread:
            raise ValueError("Provide either allocations or spreadAmountInr, not both.")
        if self.allocations is not None:
            if not self.allocations:
                raise ValueError("allocations must include at least one share.")
            seen: set[uuid.UUID] = set()
            for item in self.allocations:
                if item.share_id in seen:
                    raise ValueError("Each shareId may appear only once in allocations.")
                seen.add(item.share_id)
        return self


class ShareAllocationOut(CamelModel):
    """One payment's contribution to a share (no customer contact details)."""

    payment_id: uuid.UUID
    payer_label: str | None
    method: str
    amount_inr: int
    captured_at: datetime | None


class ShareOut(CamelModel):
    """One seat's share in the active split round."""

    id: uuid.UUID
    traveler_id: uuid.UUID | None
    label: str
    seat_number: int
    amount_inr: int
    paid_inr: int
    due_inr: int
    status: str
    link_active: bool = False
    link_expires_at: datetime | None = None
    allocations: list[ShareAllocationOut]


class SplitSummaryResponse(CamelModel):
    """Current split status, totals, and active shares for a booking."""

    booking_id: uuid.UUID
    active: bool
    split_round: int | None
    total_amount_inr: int
    total_paid_inr: int
    total_due_inr: int
    booking_balance_due_inr: int
    closed_rounds: int
    shares: list[ShareOut]


class ShareLinkOut(CamelModel):
    """Private online payment link issued for one owing booking share."""

    share_id: uuid.UUID
    label: str
    url: str
    expires_at: datetime


class ShareLinksResponse(CamelModel):
    """Batch response with private payment links for every owing active share."""

    links: list[ShareLinkOut]


class ShareTokenRequest(CamelModel):
    """Public request carrying the share payment link token strictly in the JSON body."""

    token: str = Field(min_length=20, max_length=100)


class ShareVerifyRequest(ShareTokenRequest):
    """Public request to verify a Razorpay payment for a private share link."""

    razorpay_order_id: str = Field(min_length=4, max_length=120)
    razorpay_payment_id: str = Field(min_length=4, max_length=120)
    razorpay_signature: str = Field(min_length=10, max_length=256)


class SharePaymentPublic(CamelModel):
    """Minimal public view of a single share; omits booking ref, lead info, and roster."""

    trip_title: str
    batch_code: str
    start_date: date
    end_date: date
    label: str
    amount_inr: int
    paid_inr: int
    due_inr: int
    link_expires_at: datetime
    has_pending_payment: bool
