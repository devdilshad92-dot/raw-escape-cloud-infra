import uuid
from datetime import date
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.schemas.public import CamelModel

MAX_MILESTONES = 6

MilestonePaymentStatus = Literal["UNPAID", "PARTIAL", "PAID"]
ScheduleState = Literal["NONE", "OK", "NEEDS_REVIEW", "NOT_ELIGIBLE"]


class PaymentMilestoneInput(CamelModel):
    label: str = Field(min_length=1, max_length=80)
    due_on: date
    amount_inr: int = Field(gt=0, le=100_000_000)

    @field_validator("label", mode="before")
    @classmethod
    def _clean_label(cls, value: object) -> object:
        return " ".join(value.split()) if isinstance(value, str) else value


class PaymentScheduleUpdateRequest(CamelModel):
    """Replace a booking's whole schedule. An empty list removes it."""

    # Required: an empty list removes the schedule, so it must be sent on purpose.
    milestones: list[PaymentMilestoneInput] = Field(max_length=MAX_MILESTONES)
    # The revision the form was opened on; a stale form is refused with 409.
    expected_revision: int = Field(ge=0)
    reason: str = Field(min_length=3, max_length=200)

    @field_validator("reason", mode="before")
    @classmethod
    def _clean_reason(cls, value: object) -> object:
        return " ".join(value.split()) if isinstance(value, str) else value

    @model_validator(mode="after")
    def _dates_in_order(self) -> "PaymentScheduleUpdateRequest":
        dates = [m.due_on for m in self.milestones]
        if dates != sorted(dates):
            raise ValueError("List the instalments in due-date order.")
        return self


class PaymentMilestoneView(CamelModel):
    id: uuid.UUID | None = None
    sequence: int
    label: str
    due_on: date | None
    amount_inr: int
    # Worked out on read from what the booking has covered, earliest first.
    # Null while the schedule needs a review or is not tracked: no figure beats a wrong one.
    covered_inr: int | None = None
    remaining_inr: int | None = None
    payment_status: MilestonePaymentStatus | None = None
    is_overdue: bool = False
    due_today: bool = False
    after_departure: bool = False


class PaymentScheduleResponse(CamelModel):
    booking_id: uuid.UUID
    revision: int
    state: ScheduleState
    # Why the schedule needs a review, in plain words, when it does.
    review_reasons: list[str] = Field(default_factory=list)
    total_inr: int
    covered_inr: int
    balance_due_inr: int
    scheduled_inr: int
    # Booking total minus the scheduled amount; non-zero means the schedule is out of date.
    mismatch_inr: int
    milestones: list[PaymentMilestoneView] = Field(default_factory=list)
    # From the accepted quotation, when there is no schedule yet. Dates may be missing.
    quotation_suggestion: list[PaymentMilestoneView] = Field(default_factory=list)
