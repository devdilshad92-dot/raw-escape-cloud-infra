import uuid
from typing import Literal

from pydantic import Field, field_validator

from app.schemas.public import CamelModel


class AdminSearchRequest(CamelModel):
    query: str = Field(min_length=2, max_length=80)

    @field_validator("query", mode="before")
    @classmethod
    def _trim_query(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value


class AdminSearchResultItem(CamelModel):
    kind: Literal["booking", "lead", "trip", "batch", "staff"]
    id: uuid.UUID
    title: str
    subtitle: str
    tab: str
    batch_id: uuid.UUID | None = None
    reference: str | None = None


class AdminSearchResponse(CamelModel):
    results: list[AdminSearchResultItem] = Field(default_factory=list)


class CustomerLookupRequest(CamelModel):
    phone: str = Field(min_length=4, max_length=32)
    batch_id: uuid.UUID | None = None

    @field_validator("phone", mode="before")
    @classmethod
    def _trim_phone(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value


class CustomerActiveBatchBooking(CamelModel):
    id: uuid.UUID
    public_reference: str
    seat_count: int
    status: str


class CustomerLookupLoyalty(CamelModel):
    """Present only while the programme is on and this customer has points to use."""

    points: int
    inr_per_point: float
    min_redeem_points: int
    max_redeem_percent: int


class CustomerLookupResponse(CamelModel):
    found: bool
    name: str | None = None
    email: str | None = None
    last_pickup_point: str | None = None
    trips_count: int = 0
    bookings_count: int = 0
    last_trip_title: str | None = None
    active_on_batch: list[CustomerActiveBatchBooking] = Field(default_factory=list)
    loyalty: CustomerLookupLoyalty | None = None
