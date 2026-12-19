import re
import uuid
from datetime import date, datetime
from typing import Any, Literal

from pydantic import Field, ValidationError, field_validator, model_validator

from app.schemas.admin_cms import AdminBatchPnlRow
from app.schemas.field_ops import (
    BatchRoomResponse,
    BatchVehicleResponse,
    TravelerAssignmentResponse,
)
from app.schemas.public import CamelModel

_CHECKLIST_KEY_RE = re.compile(r"^[a-z0-9_]{2,40}$")

DEFAULT_CHECKLIST_ITEMS: tuple[dict[str, Any], ...] = (
    {"key": "vehicle_confirmed", "label": "Vehicle confirmed", "mandatory": True},
    {"key": "stay_confirmed", "label": "Stay confirmed", "mandatory": True},
    {"key": "first_aid_packed", "label": "First-aid kit packed", "mandatory": True},
    {"key": "final_instructions_sent", "label": "Final instructions sent", "mandatory": True},
    {"key": "food_arranged", "label": "Food arrangements confirmed", "mandatory": False},
    {"key": "weather_reviewed", "label": "Weather reviewed", "mandatory": False},
)


def _strip_or_none(value: object) -> object:
    if isinstance(value, str):
        return value.strip() or None
    return value


class ChecklistItem(CamelModel):
    key: str
    label: str = Field(min_length=2, max_length=80)
    mandatory: bool

    @field_validator("key", mode="before")
    @classmethod
    def _validate_key(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("Checklist key must be a string.")
        cleaned = value.strip()
        if not _CHECKLIST_KEY_RE.match(cleaned):
            raise ValueError(
                "Checklist key must be 2–40 lowercase letters, digits, or underscores."
            )
        return cleaned

    @field_validator("label", mode="before")
    @classmethod
    def _trim_label(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value


class OperationsConfig(CamelModel):
    checklist: list[ChecklistItem] = Field(
        default_factory=lambda: [ChecklistItem(**item) for item in DEFAULT_CHECKLIST_ITEMS],
        max_length=20,
    )
    default_min_seats: int | None = Field(default=None, ge=1, le=500)
    leader_alert_days: int = Field(default=3, ge=1, le=60)
    readiness_alert_days: int = Field(default=3, ge=1, le=60)
    balance_alert_days: int = Field(default=3, ge=1, le=60)
    details_alert_days: int = Field(default=7, ge=1, le=60)
    min_seats_alert_days: int = Field(default=7, ge=1, le=60)
    lead_stale_hours: int = Field(default=24, ge=1, le=336)
    # Null means expense approvals are off; when set, non-finance expenses above this need approval.
    expense_approval_threshold_inr: int | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def _unique_checklist_keys(self) -> "OperationsConfig":
        seen: set[str] = set()
        for item in self.checklist:
            if item.key in seen:
                raise ValueError(f"Duplicate checklist key: {item.key}")
            seen.add(item.key)
        return self


def resolve_operations_config(raw: dict[str, Any] | None) -> OperationsConfig:
    """Re-validate stored operations config JSON, falling back to defaults when missing/invalid."""
    if raw is None:
        return OperationsConfig()
    try:
        return OperationsConfig.model_validate(raw)
    except ValidationError:
        return OperationsConfig()


class ReadinessCheckResponse(CamelModel):
    key: str
    label: str
    kind: Literal["auto", "manual"]
    mandatory: bool
    done: bool
    detail: str | None = None
    # Where the missing thing is fixed, so the screen can open it directly.
    fix: Literal["leader", "logistics", "roster", "checklist"] | None = None
    done_at: datetime | None = None
    done_by_name: str | None = None


class ChecklistTickRequest(CamelModel):
    done: bool


class BatchOperationsUpdateRequest(CamelModel):
    vehicle_type: str | None = Field(default=None, max_length=60)
    vehicle_registration: str | None = Field(default=None, max_length=20)
    driver_name: str | None = Field(default=None, max_length=150)
    driver_phone: str | None = Field(default=None, max_length=20)
    stay_name: str | None = Field(default=None, max_length=150)
    stay_contact_name: str | None = Field(default=None, max_length=150)
    stay_contact_phone: str | None = Field(default=None, max_length=20)
    reporting_note: str | None = None
    min_seats: int | None = Field(default=None, ge=1, le=500)

    @field_validator(
        "vehicle_type",
        "vehicle_registration",
        "driver_name",
        "driver_phone",
        "stay_name",
        "stay_contact_name",
        "stay_contact_phone",
        "reporting_note",
        mode="before",
    )
    @classmethod
    def _blank_to_none(cls, value: object) -> object:
        return _strip_or_none(value)


class DepartureOperationsResponse(CamelModel):
    vehicle_type: str | None = None
    vehicle_registration: str | None = None
    driver_name: str | None = None
    driver_phone: str | None = None
    stay_name: str | None = None
    stay_contact_name: str | None = None
    stay_contact_phone: str | None = None
    reporting_note: str | None = None
    min_seats: int | None = None
    effective_min_seats: int | None = None
    updated_by_admin_id: uuid.UUID | None = None
    updated_at: datetime | None = None


class DepartureTravelerRow(CamelModel):
    """Operational traveller summary; intentionally omits ID numbers, medical notes, and email."""

    id: uuid.UUID
    full_name: str
    age: int | None = None
    phone: str | None = None
    checked_in_at: datetime | None = None
    no_show_at: datetime | None = None
    forest_permit_taken: bool = False
    emergency_contact_name: str | None = None
    emergency_contact_phone: str | None = None
    emergency_contact_relationship: str | None = None
    waiver_signed: bool = False
    vehicle_id: uuid.UUID | None = None
    room_id: uuid.UUID | None = None


class DepartureBookingRow(CamelModel):
    """Operational booking summary for a departure; omits ID numbers, medical notes, and email."""

    id: uuid.UUID
    public_reference: str
    status: str
    lead_name: str
    lead_phone: str
    seat_count: int
    balance_due_inr: int
    pickup_point: str | None = None
    forest_permit_taken: bool = False
    checked_in_at: datetime | None = None
    gear_summary: str
    details_missing: int
    pass_access_token: str | None = None
    travelers: list[DepartureTravelerRow] = Field(default_factory=list)


class DeparturePickupGroup(CamelModel):
    pickup_point: str
    bookings: list[DepartureBookingRow] = Field(default_factory=list)


class DepartureSummaryResponse(CamelModel):
    batch_id: uuid.UUID
    trip_id: uuid.UUID
    trip_title: str
    batch_code: str
    start_date: date
    end_date: date
    status: str
    total_seats: int
    booked_seats: int
    blocked_seats: int = 0
    booking_closes_at: datetime | None = None
    booking_closed: bool = False
    active_seats: int
    checked_in_count: int
    balance_due_inr: int
    coordinator_admin_id: uuid.UUID | None = None
    coordinator_name: str | None = None
    readiness_percent: int
    blocked: bool
    open_checks: list[str] = Field(default_factory=list)


class DepartureDetailResponse(DepartureSummaryResponse):
    requires_permit: bool
    checks: list[ReadinessCheckResponse] = Field(default_factory=list)
    operations: DepartureOperationsResponse
    coordinator_phone: str | None = None
    pickup_groups: list[DeparturePickupGroup] = Field(default_factory=list)
    finance: AdminBatchPnlRow | None = None
    vehicles: list[BatchVehicleResponse] = Field(default_factory=list)
    rooms: list[BatchRoomResponse] = Field(default_factory=list)
    assignments: list[TravelerAssignmentResponse] = Field(default_factory=list)
    open_incident_count: int = 0


class AttentionItem(CamelModel):
    key: str
    severity: Literal["critical", "high", "medium", "info"]
    title: str
    count: int
    tab: str
    batch_id: uuid.UUID | None = None
    # Stable while the problem lasts, so a screen can remember what was already seen.
    id: str = ""
    why: str = ""
    action: str = ""
    figures: list[str] = Field(default_factory=list)
    calculated_at: datetime | None = None
