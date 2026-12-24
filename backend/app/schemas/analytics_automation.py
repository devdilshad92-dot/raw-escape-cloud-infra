"""Pydantic v2 contracts for analytics, saved reports, and internal automations."""

import uuid
from datetime import date, datetime
from typing import Any, Literal

from pydantic import Field, field_validator, model_validator

from app.schemas.public import CamelModel

# --- Analytics ---


AnalyticsGranularity = Literal["day", "month"]
AnalyticsCompare = Literal["previous", "none"]


class AnalyticsSummary(CamelModel):
    bookings: int = 0
    seats: int = 0
    cancelled_bookings: int = 0
    cancellation_rate_pct: float | None = None
    unique_customers: int = 0
    repeat_customers: int = 0
    repeat_customer_share_pct: float | None = None
    leads_total: int = 0
    leads_converted: int = 0
    lead_conversion_pct: float | None = None
    collections_paise: int | None = None
    refunds_paise: int | None = None
    net_collections_paise: int | None = None
    avg_booking_value_paise: int | None = None


class AnalyticsSeriesPoint(CamelModel):
    bucket: str
    label: str
    bookings: int = 0
    seats: int = 0
    collections_paise: int | None = None
    refunds_paise: int | None = None
    net_collections_paise: int | None = None
    avg_booking_value_paise: int | None = None


class AnalyticsBookingSourceRow(CamelModel):
    source: str
    bookings: int = 0
    seats: int = 0
    share_pct: float | None = None


class AnalyticsLeadSourceRow(CamelModel):
    source: str
    total: int = 0
    converted: int = 0
    conversion_pct: float | None = None


class AnalyticsOccupancyRow(CamelModel):
    trip_id: uuid.UUID
    trip_title: str
    month: str
    booked_seats: int = 0
    total_seats: int = 0
    occupancy_pct: float | None = None


class AnalyticsTopTripRow(CamelModel):
    trip_id: uuid.UUID
    trip_title: str
    bookings: int = 0
    seats: int = 0
    net_collections_paise: int | None = None


class AnalyticsAttributionRow(CamelModel):
    """One first-contact channel. Every step counts enquiries, so repeats count once."""

    source: str
    enquiries: int = 0
    people: int = 0
    brochure_opened: int = 0
    quoted: int = 0
    quote_opened: int = 0
    quote_accepted: int = 0
    booked: int = 0
    seats: int = 0
    net_collections_paise: int | None = None


class AnalyticsAttribution(CamelModel):
    window_days: int
    rows: list[AnalyticsAttributionRow] = Field(default_factory=list)
    unknown_bookings: int = 0
    unknown_seats: int = 0
    unknown_net_collections_paise: int | None = None
    brochure_downloads: int = 0


class AnalyticsResponse(CamelModel):
    from_date: date
    to_date: date
    compare: AnalyticsCompare
    granularity: AnalyticsGranularity
    money_visible: bool
    summary: AnalyticsSummary
    previous_from_date: date | None = None
    previous_to_date: date | None = None
    previous: AnalyticsSummary | None = None
    series: list[AnalyticsSeriesPoint] = Field(default_factory=list)
    sources: list[AnalyticsBookingSourceRow] = Field(default_factory=list)
    leads_by_source: list[AnalyticsLeadSourceRow] = Field(default_factory=list)
    occupancy: list[AnalyticsOccupancyRow] = Field(default_factory=list)
    top_trips: list[AnalyticsTopTripRow] = Field(default_factory=list)
    attribution: AnalyticsAttribution | None = None


# --- Saved reports ---


SavedReportSection = Literal[
    "kpis", "revenue", "bookings", "sources", "leads", "occupancy", "trips"
]


class SavedReportConfig(CamelModel):
    from_date: date | None = None
    to_date: date | None = None
    preset_days: int | None = Field(default=None, ge=1, le=366)
    compare: AnalyticsCompare = "previous"
    sections: list[SavedReportSection] = Field(
        default_factory=lambda: [
            "kpis",
            "revenue",
            "bookings",
            "sources",
            "leads",
            "occupancy",
            "trips",
        ],
        max_length=7,
    )

    @model_validator(mode="after")
    def _validate_range(self) -> "SavedReportConfig":
        if (self.from_date is None) != (self.to_date is None):
            raise ValueError("fromDate and toDate must both be provided or both omitted.")
        if self.from_date and self.to_date:
            if self.to_date < self.from_date:
                raise ValueError("toDate must be on or after fromDate.")
            if (self.to_date - self.from_date).days + 1 > 366:
                raise ValueError("Date range cannot exceed 366 days.")
        if self.preset_days is None and self.from_date is None:
            self.preset_days = 30
        return self


class SavedReportCreateRequest(CamelModel):
    name: str = Field(min_length=1, max_length=100)
    config: SavedReportConfig

    @field_validator("name", mode="before")
    @classmethod
    def _strip_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class SavedReportResponse(CamelModel):
    id: uuid.UUID
    admin_id: uuid.UUID
    name: str
    config: SavedReportConfig
    created_at: datetime
    updated_at: datetime


# --- Automations ---


AutomationTriggerValue = Literal[
    "LEAD_STALE",
    "FOLLOWUP_OVERDUE",
    "DEPARTURE_IN_DAYS",
    "BALANCE_DUE_IN_DAYS",
    "BOOKING_CONFIRMED",
    "WAITLIST_SEATS_FREE",
    "QUOTATION_EXPIRING",
    "DEPARTURE_NOT_READY",
    "CANCELLATION_REFUND_DUE",
]
AutomationActionValue = Literal["CREATE_TASK", "NOTIFY_STAFF", "ADD_CUSTOMER_TAG"]
AutomationRunStatusValue = Literal["DONE", "FAILED", "SKIPPED"]


class AutomationConditions(CamelModel):
    hours: int | None = Field(default=None, ge=1, le=720)
    days: int | None = Field(default=None, ge=0, le=90)


class AutomationActionConfig(CamelModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    details: str | None = Field(default=None, max_length=1000)
    priority: Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"] = "MEDIUM"
    assignee_admin_id: uuid.UUID | None = None
    target_role: Literal[
        "super_admin", "operations_manager", "finance_manager", "content_manager", "trek_leader"
    ] | None = None
    # Same limit as tags typed by staff on a customer profile.
    tag: str | None = Field(default=None, min_length=1, max_length=24)

    @field_validator("title", "details", "tag", mode="before")
    @classmethod
    def _strip_optional(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value


# These triggers point at a departure, which has no single customer to tag.
_BATCH_TRIGGERS = frozenset({"DEPARTURE_IN_DAYS", "WAITLIST_SEATS_FREE", "DEPARTURE_NOT_READY"})
_HOUR_TRIGGERS = frozenset({"LEAD_STALE", "CANCELLATION_REFUND_DUE"})
_DAY_TRIGGERS = frozenset(
    {"DEPARTURE_IN_DAYS", "BALANCE_DUE_IN_DAYS", "QUOTATION_EXPIRING", "DEPARTURE_NOT_READY"}
)


def validate_rule_semantics(
    trigger: str,
    conditions: AutomationConditions,
    action: str,
    action_config: AutomationActionConfig,
) -> None:
    if trigger in _HOUR_TRIGGERS and conditions.hours is None:
        raise ValueError(f"{trigger} requires conditions.hours (1 to 720).")
    if trigger in _DAY_TRIGGERS and conditions.days is None:
        raise ValueError(f"{trigger} requires conditions.days (0 to 90).")
    if action == "CREATE_TASK" and not action_config.title:
        raise ValueError("CREATE_TASK requires actionConfig.title.")
    if action == "NOTIFY_STAFF" and not action_config.title:
        raise ValueError("NOTIFY_STAFF requires actionConfig.title.")
    if (
        action == "NOTIFY_STAFF"
        and not action_config.assignee_admin_id
        and not action_config.target_role
    ):
        raise ValueError("NOTIFY_STAFF requires assigneeAdminId or targetRole.")
    if action == "ADD_CUSTOMER_TAG" and not action_config.tag:
        raise ValueError("ADD_CUSTOMER_TAG requires actionConfig.tag.")
    if action == "ADD_CUSTOMER_TAG" and trigger in _BATCH_TRIGGERS:
        raise ValueError("A customer tag needs a lead or booking trigger, not a departure one.")


class AutomationRuleCreateRequest(CamelModel):
    name: str = Field(min_length=1, max_length=120)
    trigger: AutomationTriggerValue
    conditions: AutomationConditions = Field(default_factory=AutomationConditions)
    action: AutomationActionValue
    action_config: AutomationActionConfig = Field(default_factory=AutomationActionConfig)
    is_active: bool = False

    @field_validator("name", mode="before")
    @classmethod
    def _strip_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def _check_semantics(self) -> "AutomationRuleCreateRequest":
        validate_rule_semantics(self.trigger, self.conditions, self.action, self.action_config)
        return self


class AutomationRuleUpdateRequest(CamelModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    trigger: AutomationTriggerValue | None = None
    conditions: AutomationConditions | None = None
    action: AutomationActionValue | None = None
    action_config: AutomationActionConfig | None = None
    is_active: bool | None = None

    @field_validator("name", mode="before")
    @classmethod
    def _strip_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def _reject_explicit_nulls(self) -> "AutomationRuleUpdateRequest":
        for field_name in ("name", "trigger", "conditions", "action", "action_config", "is_active"):
            if field_name in self.model_fields_set and getattr(self, field_name) is None:
                raise ValueError(f"{field_name} cannot be null.")
        return self


class AutomationRuleResponse(CamelModel):
    id: uuid.UUID
    name: str
    trigger: AutomationTriggerValue
    conditions: AutomationConditions
    action: AutomationActionValue
    action_config: AutomationActionConfig
    is_active: bool
    activated_at: datetime | None = None
    last_checked_at: datetime | None = None
    created_by: uuid.UUID | None = None
    created_by_name: str | None = None
    created_at: datetime
    updated_at: datetime


class AutomationRunResponse(CamelModel):
    id: uuid.UUID
    rule_id: uuid.UUID
    rule_name: str | None = None
    subject_type: str
    subject_id: str
    dedupe_key: str
    status: AutomationRunStatusValue
    attempts: int
    error_code: str | None = None
    next_retry_at: datetime | None = None
    created_at: datetime


class AutomationDryRunSubject(CamelModel):
    subject_type: str
    subject_id: str
    label: str
    dedupe_key: str


class AutomationDryRunResponse(CamelModel):
    rule_id: uuid.UUID
    count: int
    subjects: list[AutomationDryRunSubject] = Field(default_factory=list)


class AutomationMetaResponse(CamelModel):
    triggers: list[dict[str, Any]]
    actions: list[dict[str, Any]]
    last_run_at: datetime | None = None
    recommended_interval: str = "Every 5 to 10 minutes"
