"""Calculated suggestions for staff. Every figure comes with the numbers behind it."""

import uuid
from datetime import date, datetime
from typing import Any, Literal

from pydantic import Field, ValidationError, field_validator, model_validator

from app.models.finance import FINANCE_CATEGORIES, FinanceEntryKind
from app.schemas.public import CamelModel

EXPENSE_CATEGORIES = FINANCE_CATEGORIES[FinanceEntryKind.EXPENSE.value]


class LeadWeights(CamelModel):
    """Most points each part of a lead can earn. They always add up to 100."""

    follow_up: int = Field(default=25, ge=0, le=100)
    departure: int = Field(default=20, ge=0, le=100)
    stage: int = Field(default=20, ge=0, le=100)
    group_size: int = Field(default=15, ge=0, le=100)
    interest: int = Field(default=10, ge=0, le=100)
    returning: int = Field(default=10, ge=0, le=100)

    @model_validator(mode="after")
    def _adds_up(self) -> "LeadWeights":
        if sum(self.model_dump().values()) != 100:
            raise ValueError("Lead points must add up to 100.")
        return self


class InsightsConfig(CamelModel):
    """Alert limits. New business rules stay off until a super admin switches them on."""

    lead_priority_enabled: bool = False
    lead_weights: LeadWeights = Field(default_factory=LeadWeights)
    lead_high_from: int = Field(default=70, ge=1, le=100)
    lead_medium_from: int = Field(default=40, ge=0, le=99)

    break_even_alerts_enabled: bool = False
    break_even_alert_days: int = Field(default=14, ge=1, le=120)

    demand_alerts_enabled: bool = False
    slow_alert_days: int = Field(default=21, ge=1, le=180)
    slow_occupancy_percent: int = Field(default=30, ge=1, le=100)
    fast_seats_per_week: int = Field(default=5, ge=1, le=500)

    # Off: the first person in the queue is suggested first, even when a later group fits exactly.
    waitlist_exact_fit_first: bool = False
    quotation_expiry_days: int = Field(default=3, ge=1, le=30)
    inactive_customer_months: int = Field(default=6, ge=1, le=60)
    review_request_days: int = Field(default=14, ge=1, le=90)
    # Reminders about a booking: instalments or balance due, missing names, departure details.
    balance_reminder_days: int = Field(default=7, ge=1, le=60)
    roster_reminder_days: int = Field(default=14, ge=1, le=90)
    departure_update_days: int = Field(default=2, ge=1, le=14)

    refund_old_days: int = Field(default=7, ge=1, le=90)
    duplicate_bill_days: int = Field(default=7, ge=0, le=60)
    duplicate_expense_days: int = Field(default=3, ge=0, le=60)
    receipt_needed_above_inr: int = Field(default=2000, ge=0, le=10_000_000)
    cost_above_usual_percent: int = Field(default=30, ge=1, le=500)
    min_past_departures: int = Field(default=5, ge=3, le=50)

    @model_validator(mode="after")
    def _ordered(self) -> "InsightsConfig":
        if self.lead_medium_from >= self.lead_high_from:
            raise ValueError("The high lead score must be above the medium one.")
        return self


def resolve_insights_config(raw: dict[str, Any] | None) -> InsightsConfig:
    try:
        return InsightsConfig.model_validate(raw or {})
    except ValidationError:
        return InsightsConfig()


# --- Departure money ---------------------------------------------------------------------------


class CostEstimateLine(CamelModel):
    category: str
    basis: Literal["FIXED", "PER_TRAVELLER", "PER_VEHICLE"]
    # 0 says this cost does not apply, which is different from not having planned it.
    amount_inr: int = Field(ge=0, le=100_000_000)
    seats_per_vehicle: int | None = Field(default=None, ge=1, le=100)
    note: str | None = Field(default=None, max_length=200)
    is_complete: bool = False

    @field_validator("category")
    @classmethod
    def _known(cls, value: str) -> str:
        if value not in EXPENSE_CATEGORIES:
            raise ValueError("Choose one of the trip expense categories.")
        return value

    @model_validator(mode="after")
    def _vehicle_seats(self) -> "CostEstimateLine":
        if (self.basis == "PER_VEHICLE") != (self.seats_per_vehicle is not None):
            raise ValueError("Enter the seats per vehicle for a per-vehicle cost, and only then.")
        return self


class CostEstimatesRequest(CamelModel):
    lines: list[CostEstimateLine] = Field(max_length=40)


class CategoryCost(CamelModel):
    category: str
    # Approved expenses, then expenses waiting for approval and bills not yet logged.
    actual_paise: int
    committed_paise: int
    planned_paise: int
    # Planned money not yet covered by a real cost.
    still_expected_paise: int
    complete: bool


class ProjectionScenario(CamelModel):
    key: Literal["now", "break_even", "full"]
    seats: int
    income_paise: int
    cost_paise: int
    profit_paise: int


class DepartureProjection(CamelModel):
    batch_id: uuid.UUID
    trip_title: str
    batch_code: str
    start_date: date
    travellers: int
    capacity: int
    received_paise: int
    owed_to_customers_paise: int
    still_to_collect_paise: int
    margin_paise: int
    tax_paise: int
    projected_income_paise: int
    projected_cost_paise: int
    projected_profit_paise: int
    credit_used_paise: int
    seat_price_inr: int
    categories: list[CategoryCost]
    # Expense categories with no plan and no real cost; the forecast leaves them out.
    missing_categories: list[str]
    incomplete: bool
    break_even_status: Literal[
        "COSTS_MISSING", "REACHED", "SEATS_NEEDED", "NOT_REACHABLE", "LOSS_PER_SEAT"
    ]
    break_even_seats: int | None = None
    seats_needed: int | None = None
    scenarios: list[ProjectionScenario]
    calculated_at: datetime


class BatchCostPlanResponse(CamelModel):
    lines: list[CostEstimateLine]
    projection: DepartureProjection


# --- Demand ------------------------------------------------------------------------------------


class SellOutEstimate(CamelModel):
    earliest: date
    latest: date
    evidence: str


class DepartureDemand(CamelModel):
    batch_id: uuid.UUID
    trip_title: str
    batch_code: str
    start_date: date
    days_to_start: int
    booking_closes_at: datetime | None = None
    travelling_seats: int
    sellable_seats: int
    seats_left: int
    occupancy_percent: int
    new_seats_24h: int
    new_seats_7d: int
    lost_seats_7d: int
    waitlist_seats: int
    pace: Literal["FAST", "SLOW", "NORMAL"]
    pace_reason: str
    # Average final occupancy of this trek's finished departures, when there are enough.
    usual_occupancy_percent: int | None = None
    past_departures: int
    sell_out: SellOutEstimate | None = None
    history_note: str | None = None


class UnmetDemand(CamelModel):
    """People who want dates that are full or do not exist yet."""

    trip_id: uuid.UUID
    trip_title: str
    waitlist_seats_on_full: int
    # Month (1-12) to open leads asking for it, where no departure with seats exists.
    lead_months_without_departure: dict[int, int]
    reason: str


class DemandResponse(CamelModel):
    departures: list[DepartureDemand]
    unmet: list[UnmetDemand]
    calculated_at: datetime


# --- Sales -------------------------------------------------------------------------------------


class WaitlistMatch(CamelModel):
    entry_id: uuid.UUID
    batch_id: uuid.UUID
    trip_title: str
    batch_code: str
    start_date: date
    name: str
    phone: str
    whatsapp_opt_in: bool
    seats_requested: int
    seats_left: int
    position: int
    exact_fit: bool
    already_notified: bool
    reason: str
    message: str


class ScorePart(CamelModel):
    label: str
    points: int
    max_points: int


class LeadPriority(CamelModel):
    lead_id: uuid.UUID
    score: int
    level: Literal["HIGH", "MEDIUM", "LOW"]
    parts: list[ScorePart]


class LeadPrioritiesResponse(CamelModel):
    enabled: bool
    items: list[LeadPriority]


class FollowUpItem(CamelModel):
    key: str
    kind: Literal[
        "ABANDONED_CHECKOUT",
        "INACTIVE_CUSTOMER",
        "REVIEW_REQUEST",
        "QUOTE_EXPIRING",
        "BALANCE_REMINDER",
        "ROSTER_REMINDER",
        "DEPARTURE_UPDATE",
    ]
    name: str
    phone: str | None = None
    detail: str
    on_date: date
    # A suggested draft; staff may pick one of their own templates instead.
    message: str
    booking_id: uuid.UUID | None = None
    customer_id: uuid.UUID | None = None
    lead_id: uuid.UUID | None = None
    # False when the person did not agree to WhatsApp nudges; consent_note says what to do.
    can_whatsapp: bool = True
    consent_note: str | None = None
    # Values for {{name}}, {{trip}}, {{date}} and {{reference}} in a template.
    template_vars: dict[str, str] = Field(default_factory=dict)
    last_messaged_at: datetime | None = None


# --- Finance, staff and content ----------------------------------------------------------------


class ReviewItem(CamelModel):
    """Something a person should look at. Never a claim that anything is wrong."""

    key: str
    check: Literal[
        "REFUND_OLD",
        "BILL_OVERDUE",
        "REIMBURSEMENT_WAITING",
        "POSSIBLE_DUPLICATE_BILL",
        "POSSIBLE_DUPLICATE_EXPENSE",
        "NO_RECEIPT",
        "COST_ABOVE_USUAL",
        "PAYMENT_NEEDS_REFUND",
    ]
    title: str
    why: str
    amount_paise: int
    on_date: date | None = None
    tab: str
    batch_id: uuid.UUID | None = None


class FinanceReviewResponse(CamelModel):
    items: list[ReviewItem]
    calculated_at: datetime


class CashFlowLine(CamelModel):
    kind: Literal["BALANCE", "VENDOR_BILL", "REIMBURSEMENT", "REFUND"]
    label: str
    amount_paise: int
    on_date: date | None = None
    batch_id: uuid.UUID | None = None


class CashFlowPeriod(CamelModel):
    days: int
    in_paise: int
    out_paise: int
    net_paise: int


class CashFlowResponse(CamelModel):
    periods: list[CashFlowPeriod]
    dated: list[CashFlowLine]
    undated: list[CashFlowLine]
    # Average of recent months, shown beside the forecast because it has no due date.
    usual_monthly_overheads_paise: int
    notes: list[str]
    calculated_at: datetime


class LeaderSuggestion(CamelModel):
    admin_id: uuid.UUID
    name: str
    available: bool
    reasons: list[str]
    led_this_trek: int
    led_total: int
    departures_near: int


class ContentGap(CamelModel):
    field: str
    level: Literal["REQUIRED", "RECOMMENDED", "OPTIONAL"]
    message: str


class TripQuality(CamelModel):
    trip_id: uuid.UUID
    title: str
    slug: str
    is_published: bool
    percent: int
    gaps: list[ContentGap]


class TodayMoney(CamelModel):
    """Captured payments and processed refunds. Only for roles that see money."""

    collected_today_paise: int
    refunded_today_paise: int
    collected_month_paise: int
    refunded_month_paise: int


class TodayGroupPipeline(CamelModel):
    """Colleges, companies and groups too large for public checkout."""

    open_enquiries: int
    people: int
    quotes_waiting: int
    quotes_value_inr: int


class TodaySnapshot(CamelModel):
    date: date
    confirmed_bookings: int
    confirmed_seats: int
    occupancy_days: int
    departures: int
    booked_seats: int
    capacity: int
    balance_due_inr: int
    bookings_owing: int
    groups: TodayGroupPipeline
    money: TodayMoney | None = None
