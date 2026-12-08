import uuid
from datetime import UTC, datetime
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.models.promo_code import MAX_PROMO_PERCENT, PROMO_CODE_PATTERN
from app.schemas.public import CamelModel

PromoDiscountTypeLiteral = Literal["PERCENT", "FLAT"]
MAX_PROMO_TRIPS = 100


def _aware(value: datetime | None) -> datetime | None:
    """Treat timestamps without an offset as UTC."""
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value


def validate_promo_rules(
    *,
    discount_type: str,
    discount_value: int,
    max_discount_inr: int | None,
    starts_at: datetime | None,
    ends_at: datetime | None,
) -> None:
    """Cross-field rules shared by create and the merged PATCH state."""
    if discount_type == "PERCENT" and discount_value > MAX_PROMO_PERCENT:
        raise ValueError(f"Percentage discounts can be at most {MAX_PROMO_PERCENT}%.")
    if discount_type == "FLAT" and max_discount_inr is not None:
        raise ValueError("maxDiscountInr only applies to percentage discounts.")
    if starts_at is not None and ends_at is not None and ends_at <= starts_at:
        raise ValueError("endsAt must be after startsAt.")


class AdminPromoCodeCreateRequest(CamelModel):
    code: str = Field(min_length=3, max_length=32)
    description: str | None = Field(default=None, max_length=200)
    discount_type: PromoDiscountTypeLiteral
    discount_value: int = Field(ge=1, le=10_000_000)
    max_discount_inr: int | None = Field(default=None, ge=1, le=10_000_000)
    min_seats: int = Field(default=1, ge=1, le=20)
    min_subtotal_inr: int | None = Field(default=None, ge=0, le=10_000_000)
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    max_uses: int | None = Field(default=None, ge=1, le=1_000_000)
    max_uses_per_email: int | None = Field(default=None, ge=1, le=1000)
    is_active: bool = True
    trip_ids: list[uuid.UUID] = Field(default_factory=list, max_length=MAX_PROMO_TRIPS)

    @field_validator("code", mode="before")
    @classmethod
    def normalize_code(cls, value: object) -> object:
        if isinstance(value, str):
            code = value.strip().upper()
            if not PROMO_CODE_PATTERN.fullmatch(code):
                raise ValueError(
                    "Use 3–32 letters, digits, hyphens or underscores, starting with a letter "
                    "or digit."
                )
            return code
        return value

    @field_validator("description", mode="before")
    @classmethod
    def strip_description(cls, value: object) -> object:
        return (value.strip() or None) if isinstance(value, str) else value

    @field_validator("starts_at", "ends_at")
    @classmethod
    def assume_utc(cls, value: datetime | None) -> datetime | None:
        return _aware(value)

    @model_validator(mode="after")
    def validate_rules(self) -> "AdminPromoCodeCreateRequest":
        validate_promo_rules(
            discount_type=self.discount_type,
            discount_value=self.discount_value,
            max_discount_inr=self.max_discount_inr,
            starts_at=self.starts_at,
            ends_at=self.ends_at,
        )
        return self


class AdminPromoCodeUpdateRequest(CamelModel):
    """Partial update. The code itself cannot change; create a new code instead."""

    description: str | None = Field(default=None, max_length=200)
    discount_type: PromoDiscountTypeLiteral | None = None
    discount_value: int | None = Field(default=None, ge=1, le=10_000_000)
    max_discount_inr: int | None = Field(default=None, ge=1, le=10_000_000)
    min_seats: int | None = Field(default=None, ge=1, le=20)
    min_subtotal_inr: int | None = Field(default=None, ge=0, le=10_000_000)
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    max_uses: int | None = Field(default=None, ge=1, le=1_000_000)
    max_uses_per_email: int | None = Field(default=None, ge=1, le=1000)
    is_active: bool | None = None
    trip_ids: list[uuid.UUID] | None = Field(default=None, max_length=MAX_PROMO_TRIPS)

    @field_validator("description", mode="before")
    @classmethod
    def strip_description(cls, value: object) -> object:
        return (value.strip() or None) if isinstance(value, str) else value

    @field_validator("starts_at", "ends_at")
    @classmethod
    def assume_utc(cls, value: datetime | None) -> datetime | None:
        return _aware(value)

    @model_validator(mode="after")
    def reject_null_required(self) -> "AdminPromoCodeUpdateRequest":
        for name in ("discount_type", "discount_value", "min_seats", "is_active", "trip_ids"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null.")
        return self


class AdminPromoCodeResponse(CamelModel):
    id: uuid.UUID
    code: str
    description: str | None = None
    discount_type: str
    discount_value: int
    max_discount_inr: int | None = None
    min_seats: int
    min_subtotal_inr: int | None = None
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    max_uses: int | None = None
    max_uses_per_email: int | None = None
    is_active: bool
    trip_ids: list[uuid.UUID]
    # Bookings that currently count as uses (live holds plus confirmed bookings).
    uses: int
    created_at: datetime
    updated_at: datetime
