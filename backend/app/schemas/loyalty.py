import uuid
from datetime import datetime
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.schemas.public import CamelModel

LoyaltyKindLiteral = Literal["EARN", "REDEEM", "REVERSAL", "ADJUST", "EXPIRE"]


class LoyaltyTierConfig(CamelModel):
    name: str = Field(min_length=1, max_length=60)
    min_completed_trips: int = Field(ge=0, le=1000)

    @field_validator("name", mode="before")
    @classmethod
    def strip_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class LoyaltyConfig(CamelModel):
    enabled: bool = False
    points_per_1000_inr: int = Field(default=0, ge=0, le=10_000)
    inr_per_point: float = Field(default=0, ge=0, le=10_000)
    min_redeem_points: int = Field(default=0, ge=0, le=1_000_000)
    max_redeem_percent: int = Field(default=0, ge=0, le=100)
    expiry_months: int | None = Field(default=None, ge=1, le=120)
    tiers: list[LoyaltyTierConfig] = Field(default_factory=list, max_length=10)

    @model_validator(mode="after")
    def check_redeem_cap(self) -> "LoyaltyConfig":
        # A blank cap must never mean "points can pay for the whole trip".
        if self.enabled and self.inr_per_point > 0 and self.max_redeem_percent < 1:
            raise ValueError("Set the maximum share of the fare points can pay for (1-100%).")
        return self


class LoyaltyEntryResponse(CamelModel):
    id: uuid.UUID
    customer_id: uuid.UUID
    booking_id: uuid.UUID | None = None
    kind: str
    points: int
    note: str | None = None
    created_by: uuid.UUID | None = None
    created_at: datetime


class LoyaltyAdjustRequest(CamelModel):
    points: int = Field(ge=-1_000_000, le=1_000_000)
    note: str = Field(min_length=1, max_length=200)

    @field_validator("note", mode="before")
    @classmethod
    def strip_note(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("points")
    @classmethod
    def non_zero_points(cls, value: int) -> int:
        if value == 0:
            raise ValueError("points cannot be zero.")
        return value


class LoyaltyAdjustResponse(CamelModel):
    entry: LoyaltyEntryResponse
    balance: int
