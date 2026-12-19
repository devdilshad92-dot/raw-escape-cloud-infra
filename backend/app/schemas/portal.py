"""Pydantic schemas for the customer portal and change requests."""

import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import Field, field_validator

from app.schemas.public import CamelModel

ChangeRequestKindValue = Literal["DATE_CHANGE", "CANCELLATION", "DETAILS", "OTHER"]
ChangeRequestStatusValue = Literal["OPEN", "APPROVED", "DECLINED", "DONE"]
ChangeRequestDecision = Literal["APPROVED", "DECLINED", "DONE"]


class PortalSessionRequest(CamelModel):
    public_reference: str = Field(min_length=3, max_length=40)
    email: str = Field(min_length=3, max_length=255)

    @field_validator("public_reference", "email", mode="before")
    @classmethod
    def strip_value(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class PortalSessionResponse(CamelModel):
    token: str
    expires_in_seconds: int
    public_reference: str


class ChangeRequestCreateRequest(CamelModel):
    kind: ChangeRequestKindValue
    message: str = Field(min_length=1, max_length=1000)

    @field_validator("message", mode="before")
    @classmethod
    def strip_message(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class ChangeRequestResponse(CamelModel):
    id: uuid.UUID
    booking_id: uuid.UUID
    kind: ChangeRequestKindValue
    message: str
    status: ChangeRequestStatusValue
    # Shown to the customer as the team's reply.
    staff_note: str | None = None
    handled_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class AdminChangeRequestResponse(ChangeRequestResponse):
    handled_by: uuid.UUID | None = None
    public_reference: str
    trip_title: str
    batch_code: str
    lead_name: str
    start_date: date


class AdminChangeRequestUpdateRequest(CamelModel):
    status: ChangeRequestDecision
    staff_note: str | None = Field(default=None, max_length=500)

    @field_validator("staff_note", mode="before")
    @classmethod
    def strip_note(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value


class PortalTripSummary(CamelModel):
    booking_id: uuid.UUID
    public_reference: str
    status: str
    trip_slug: str
    trip_title: str
    batch_code: str
    start_date: date
    end_date: date
    seat_count: int
    total_amount_inr: int
    balance_due_inr: int
    share_token: str
    # Newest first, answered ones included: this is where the customer reads the team's reply.
    change_requests: list[ChangeRequestResponse] = Field(default_factory=list)
