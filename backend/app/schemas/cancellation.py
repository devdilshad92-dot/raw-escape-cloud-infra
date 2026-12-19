import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.schemas.public import CamelModel

CancellationKindLiteral = Literal["CUSTOMER", "OPERATOR", "WEATHER", "NO_SHOW"]


class CancellationTierSchema(CamelModel):
    """Refund percentage when at least this many days are left before the trek starts."""

    min_days_before: int = Field(ge=0, le=365)
    refund_percent: int = Field(ge=0, le=100)


class CancellationRulesSchema(CamelModel):
    """Days are calendar days in India time, counted to the trek's start date."""

    tiers: list[CancellationTierSchema] = Field(min_length=1, max_length=12)
    operator_refund_percent: int = Field(ge=0, le=100)
    weather_refund_percent: int = Field(ge=0, le=100)
    no_show_refund_percent: int = Field(ge=0, le=100)

    @model_validator(mode="after")
    def _ordered_tiers(self) -> "CancellationRulesSchema":
        tiers = sorted(self.tiers, key=lambda t: t.min_days_before, reverse=True)
        days = [t.min_days_before for t in tiers]
        if len(set(days)) != len(days):
            raise ValueError("Each tier needs a different number of days.")
        if days[-1] != 0:
            raise ValueError("Add a tier for 0 days, so every cancellation has a rule.")
        if any(a.refund_percent < b.refund_percent for a, b in zip(tiers, tiers[1:], strict=False)):
            raise ValueError("A later cancellation cannot refund more than an earlier one.")
        self.tiers = tiers
        return self

    def percent_for(self, kind: str, days_before: int) -> int:
        if kind == "OPERATOR":
            return self.operator_refund_percent
        if kind == "WEATHER":
            return self.weather_refund_percent
        if kind == "NO_SHOW":
            return self.no_show_refund_percent
        days = max(0, days_before)
        return next(t.refund_percent for t in self.tiers if days >= t.min_days_before)


class CancellationPolicyWriteRequest(CamelModel):
    name: str = Field(min_length=3, max_length=120)
    trip_id: uuid.UUID | None = None
    rules: CancellationRulesSchema


class CancellationPolicyPublishRequest(CamelModel):
    effective_from: date


class CancellationPolicyResponse(CamelModel):
    id: uuid.UUID
    name: str
    trip_id: uuid.UUID | None = None
    status: str
    rules: CancellationRulesSchema
    effective_from: date | None = None
    published_at: datetime | None = None
    # The version a new booking would be made under today.
    in_force: bool = False


class RefundRulesSchema(CamelModel):
    """The refund rules a customer accepts when booking today."""

    policy_id: uuid.UUID
    name: str
    effective_from: date
    rules: CancellationRulesSchema


class CancelledGearSchema(CamelModel):
    item_id: str = Field(min_length=1, max_length=40)
    mode: Literal["RENT", "BUY"]
    quantity: int = Field(ge=1, le=100)


class CancellationPreviewRequest(CamelModel):
    kind: CancellationKindLiteral = "CUSTOMER"
    traveler_ids: list[uuid.UUID] = Field(default_factory=list, max_length=100)
    # Seats that were booked but have no traveller name yet.
    unnamed_seats: int = Field(default=0, ge=0, le=100)
    # Gear staff have checked can be given back; the rest stays charged. Cancelling the whole
    # booking adds all uncollected gear by itself, except for a no-show.
    gear: list[CancelledGearSchema] = Field(default_factory=list, max_length=50)
    # Required when no policy applies. Replacing a policy's charge needs refund permission.
    charge_inr: int | None = Field(default=None, ge=0, le=10_000_000)

    @field_validator("traveler_ids")
    @classmethod
    def _distinct(cls, value: list[uuid.UUID]) -> list[uuid.UUID]:
        if len(set(value)) != len(value):
            raise ValueError("The same traveller is listed twice.")
        return value

    @model_validator(mode="after")
    def _some_seats(self) -> "CancellationPreviewRequest":
        if not self.traveler_ids and self.unnamed_seats == 0:
            raise ValueError("Choose at least one seat to cancel.")
        return self


class CancellationConfirmRequest(CancellationPreviewRequest):
    reason: str = Field(min_length=3, max_length=255)
    # What the staff member saw in the preview; a mismatch means the booking has changed.
    expected_total_inr: int = Field(ge=0)
    expected_refundable_paise: int = Field(ge=0)

    @field_validator("reason", mode="before")
    @classmethod
    def _strip_reason(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class CancellationGearOption(CamelModel):
    item_id: str
    name: str
    mode: str
    quantity: int
    unit_price_inr: int
    # NOT_ISSUED, ISSUED, RETURNED or DELIVERED; null when nobody has recorded it.
    status: str | None = None


class CancellationQuoteResponse(CamelModel):
    seats: int
    remaining_seats: int
    whole_booking: bool
    days_before: int
    policy_name: str | None = None
    refund_percent: int | None = None
    # No policy applies and no charge was entered, so the figures below are not final.
    needs_manual_charge: bool
    original_total_inr: int
    cancelled_value_inr: int
    charge_inr: int
    new_total_inr: int
    paid_paise: int
    refunded_paise: int
    refundable_paise: int
    balance_due_inr: int
    # Gear on the booking that is not part of this cancellation and stays charged.
    gear_to_review: list[CancellationGearOption] = Field(default_factory=list)
    # Gear being given back, its price, and how much of that price is kept (null when staff
    # entered one charge for everything).
    cancelled_gear: list[CancellationGearOption] = Field(default_factory=list)
    gear_value_inr: int = 0
    gear_charge_inr: int | None = None
    invoice_needs_correction: bool = False


class BookingCancellationResponse(CamelModel):
    id: uuid.UUID
    booking_id: uuid.UUID
    kind: str
    reason: str
    whole_booking: bool
    seats: int
    refund_percent: int | None = None
    cancelled_value_inr: int
    charge_inr: int
    refundable_paise: int
    refunded_paise: int
    pending_paise: int
    # Given as travel credit, or sent back to the booking these seats were moved from.
    credited_paise: int = 0
    # Still to be returned; a failed refund shows up here again.
    outstanding_paise: int
    created_at: datetime


class CancellationConfirmResponse(CamelModel):
    cancellation: BookingCancellationResponse
    booking_status: str
    remaining_seats: int
    total_amount_inr: int
    balance_due_inr: int
    invoice_needs_correction: bool
    idempotent_replay: bool = False
