"""Pydantic schemas for field operations: vehicles, rooms, assignments, incidents, scan."""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import Field, field_validator

from app.schemas.public import CamelModel

IncidentSeverityValue = Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]
IncidentCategoryValue = Literal[
    "INJURY", "ILLNESS", "WEATHER", "VEHICLE", "LOST_PROPERTY", "CONDUCT", "OTHER"
]
IncidentStatusValue = Literal["OPEN", "RESOLVED"]


def _strip_or_none(value: object) -> object:
    if isinstance(value, str):
        return value.strip() or None
    return value


def _strip_required(value: object) -> object:
    if isinstance(value, str):
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank.")
        return cleaned
    return value


def _reject_null(value: object) -> object:
    """PATCH fields may be left out, but a required column cannot be cleared."""
    if value is None:
        raise ValueError("Field cannot be empty.")
    return value


class BatchVehicleCreateRequest(CamelModel):
    vendor_id: uuid.UUID | None = None
    label: str = Field(min_length=1, max_length=80)
    registration: str | None = Field(default=None, max_length=30)
    driver_name: str | None = Field(default=None, max_length=150)
    driver_phone: str | None = Field(default=None, max_length=20)
    capacity: int | None = Field(default=None, gt=0, le=500)
    sort_order: int = Field(default=0, ge=0, le=1000)

    _label = field_validator("label", mode="before")(_strip_required)
    _opt = field_validator("registration", "driver_name", "driver_phone", mode="before")(
        _strip_or_none
    )


class BatchVehicleUpdateRequest(CamelModel):
    vendor_id: uuid.UUID | None = None
    label: str | None = Field(default=None, min_length=1, max_length=80)
    registration: str | None = Field(default=None, max_length=30)
    driver_name: str | None = Field(default=None, max_length=150)
    driver_phone: str | None = Field(default=None, max_length=20)
    capacity: int | None = Field(default=None, gt=0, le=500)
    sort_order: int | None = Field(default=None, ge=0, le=1000)

    _label = field_validator("label", mode="before")(_strip_required)
    _not_null = field_validator("label", "sort_order")(_reject_null)
    _opt = field_validator("registration", "driver_name", "driver_phone", mode="before")(
        _strip_or_none
    )


class BatchVehicleResponse(CamelModel):
    id: uuid.UUID
    batch_id: uuid.UUID
    vendor_id: uuid.UUID | None = None
    label: str
    registration: str | None = None
    driver_name: str | None = None
    driver_phone: str | None = None
    capacity: int | None = None
    sort_order: int = 0
    assigned_count: int = 0


class BatchRoomCreateRequest(CamelModel):
    label: str = Field(min_length=1, max_length=60)
    capacity: int = Field(ge=1, le=20)
    notes: str | None = Field(default=None, max_length=500)

    _label = field_validator("label", mode="before")(_strip_required)
    _notes = field_validator("notes", mode="before")(_strip_or_none)


class BatchRoomUpdateRequest(CamelModel):
    label: str | None = Field(default=None, min_length=1, max_length=60)
    capacity: int | None = Field(default=None, ge=1, le=20)
    notes: str | None = Field(default=None, max_length=500)

    _label = field_validator("label", mode="before")(_strip_required)
    _not_null = field_validator("label", "capacity")(_reject_null)
    _notes = field_validator("notes", mode="before")(_strip_or_none)


class BatchRoomResponse(CamelModel):
    id: uuid.UUID
    batch_id: uuid.UUID
    label: str
    capacity: int
    notes: str | None = None
    assigned_count: int = 0


class TravelerAssignmentItem(CamelModel):
    traveler_id: uuid.UUID
    vehicle_id: uuid.UUID | None = None
    room_id: uuid.UUID | None = None


class BulkAssignmentsRequest(CamelModel):
    assignments: list[TravelerAssignmentItem] = Field(min_length=1, max_length=200)


class TravelerAssignmentResponse(CamelModel):
    traveler_id: uuid.UUID
    vehicle_id: uuid.UUID | None = None
    room_id: uuid.UUID | None = None


class BulkAssignmentsResponse(CamelModel):
    assignments: list[TravelerAssignmentResponse] = Field(default_factory=list)


class IncidentCreateRequest(CamelModel):
    booking_id: uuid.UUID | None = None
    severity: IncidentSeverityValue
    category: IncidentCategoryValue
    occurred_at: datetime
    summary: str = Field(min_length=3, max_length=200)
    details: str = Field(min_length=3, max_length=4000)
    action_taken: str | None = Field(default=None, max_length=2000)

    _req = field_validator("summary", "details", mode="before")(_strip_required)
    _opt = field_validator("action_taken", mode="before")(_strip_or_none)


class IncidentResolveRequest(CamelModel):
    action_taken: str | None = Field(default=None, max_length=2000)

    _opt = field_validator("action_taken", mode="before")(_strip_or_none)


class IncidentReportResponse(CamelModel):
    id: uuid.UUID
    batch_id: uuid.UUID
    booking_id: uuid.UUID | None = None
    severity: IncidentSeverityValue
    category: IncidentCategoryValue
    occurred_at: datetime
    summary: str
    details: str
    action_taken: str | None = None
    status: IncidentStatusValue
    reported_by: uuid.UUID | None = None
    reported_by_name: str | None = None
    resolved_by: uuid.UUID | None = None
    resolved_by_name: str | None = None
    resolved_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class CheckInScanRequest(CamelModel):
    code: str = Field(min_length=1, max_length=500)

    _code = field_validator("code", mode="before")(_strip_required)
