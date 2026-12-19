import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.schemas.public import CamelModel

GearStatusLiteral = Literal["NOT_ISSUED", "ISSUED", "RETURNED", "DELIVERED"]


class TravelCreditConfig(CamelModel):
    """Off until the owner decides how long a credit lasts."""

    enabled: bool = False
    valid_months: int | None = Field(default=None, ge=1, le=60)

    @model_validator(mode="after")
    def _needs_validity(self) -> "TravelCreditConfig":
        if self.enabled and self.valid_months is None:
            raise ValueError("Set how many months a credit lasts before switching it on.")
        return self


class TravelCreditIssueRequest(CamelModel):
    cancellation_id: uuid.UUID
    amount_paise: int = Field(ge=100, le=1_000_000_000)
    note: str | None = Field(default=None, max_length=255)


class TravelCreditRedeemRequest(CamelModel):
    credit_id: uuid.UUID
    amount_inr: int = Field(ge=1, le=10_000_000)


class TravelCreditRestoreRequest(CamelModel):
    credit_id: uuid.UUID


class ReasonRequest(CamelModel):
    reason: str = Field(min_length=3, max_length=255)

    @field_validator("reason", mode="before")
    @classmethod
    def _strip(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class TravelCreditResponse(CamelModel):
    id: uuid.UUID
    code: str
    customer_id: uuid.UUID
    customer_name: str
    source_booking_id: uuid.UUID
    source_reference: str
    status: Literal["ACTIVE", "USED", "EXPIRED", "CANCELLED"]
    issued_paise: int
    used_paise: int
    # What can still be used today: zero once expired or cancelled.
    available_paise: int
    expires_on: date
    note: str | None = None
    created_at: datetime


class BookingCreditUse(CamelModel):
    credit_id: uuid.UUID
    code: str
    amount_paise: int


class BookingCreditsResponse(CamelModel):
    enabled: bool
    applied_paise: int
    applied: list[BookingCreditUse]
    balance_due_inr: int
    # Given from this booking's cancellations.
    issued: list[TravelCreditResponse]
    # The same customer's credit that could pay this booking's balance.
    usable: list[TravelCreditResponse]


class TravelCreditListResponse(CamelModel):
    items: list[TravelCreditResponse]
    total: int
    # Owed to customers as credit right now. Not cash received and not a cost.
    liability_paise: int
    issued_paise: int
    redeemed_paise: int
    expired_paise: int


class BookingMoveRequest(CamelModel):
    target_batch_id: uuid.UUID
    traveler_ids: list[uuid.UUID] = Field(default_factory=list, max_length=100)
    unnamed_seats: int = Field(default=0, ge=0, le=100)
    # Fare for the moved seats on the new departure; left out, the server works it out.
    new_fare_inr: int | None = Field(default=None, ge=0, le=10_000_000)

    @field_validator("traveler_ids")
    @classmethod
    def _distinct(cls, value: list[uuid.UUID]) -> list[uuid.UUID]:
        if len(set(value)) != len(value):
            raise ValueError("The same traveller is listed twice.")
        return value

    @model_validator(mode="after")
    def _some_seats(self) -> "BookingMoveRequest":
        if not self.traveler_ids and self.unnamed_seats == 0:
            raise ValueError("Choose at least one seat to move.")
        return self


class BookingMoveConfirmRequest(BookingMoveRequest):
    reason: str = Field(min_length=3, max_length=255)
    # What the staff member saw; a mismatch means the booking has changed.
    expected_new_fare_inr: int = Field(ge=0)
    expected_moved_paise: int = Field(ge=0)


class BookingMoveQuoteResponse(CamelModel):
    seats: int
    whole_booking: bool
    same_trip: bool
    target_trip_title: str
    target_batch_code: str
    target_start_date: date
    seats_left_after: int
    old_fare_inr: int
    new_fare_inr: int
    fare_difference_inr: int
    # Paid money that goes with the moved seats (a whole booking keeps all of its money).
    moved_paise: int
    moved_total_inr: int
    moved_balance_due_inr: int
    # Paid above the new price: staff return it with a refund that keeps the seats.
    overpaid_paise: int
    remaining_seats: int
    remaining_total_inr: int
    remaining_balance_due_inr: int
    gear_stays: bool
    invoice_needs_correction: bool


class BookingMoveResponse(CamelModel):
    transfer_id: uuid.UUID
    booking_id: uuid.UUID
    new_booking_id: uuid.UUID | None = None
    new_reference: str | None = None
    seats: int
    moved_paise: int
    overpaid_paise: int
    idempotent_replay: bool = False


class MovedMoneyReturnResponse(CamelModel):
    returned_paise: int
    source_booking_id: uuid.UUID
    source_reference: str


class GearFulfilmentRequest(CamelModel):
    item_id: str = Field(min_length=1, max_length=40)
    mode: Literal["RENT", "BUY"]
    status: GearStatusLiteral


class GearFulfilmentLine(CamelModel):
    item_id: str
    name: str
    mode: str
    quantity: int
    status: GearStatusLiteral | None = None
