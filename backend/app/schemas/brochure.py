from datetime import date
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.core.url_safety import validate_link
from app.schemas.public import CamelModel

BrochureTemplate = Literal["editorial_heritage", "alpine_minimal", "midnight_expedition"]
BROCHURE_TEMPLATES: tuple[str, ...] = (
    "editorial_heritage",
    "alpine_minimal",
    "midnight_expedition",
)
DEFAULT_BROCHURE_TEMPLATE: BrochureTemplate = "editorial_heritage"

MAX_BROCHURE_PRICE_INR = 10_000_000


class BrochureBatchDate(CamelModel):
    """Quote-specific departure dates that replace the live batch list in a custom brochure."""

    start_date: date
    end_date: date
    label: str = Field(default="", max_length=60)

    @field_validator("label", mode="before")
    @classmethod
    def strip_label(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def validate_range(self) -> "BrochureBatchDate":
        if self.end_date < self.start_date:
            raise ValueError("endDate must be on or after startDate.")
        return self


class AdminBrochureRequest(CamelModel):
    """Per-quote customization for an admin-generated brochure. Nothing here is persisted."""

    template: BrochureTemplate = DEFAULT_BROCHURE_TEMPLATE
    accent_color_hex: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")
    cover_image_url: str | None = Field(default=None, max_length=500)
    prepared_for: str | None = Field(default=None, max_length=120)
    custom_price_inr: int | None = Field(default=None, ge=0, le=MAX_BROCHURE_PRICE_INR)
    custom_original_price_inr: int | None = Field(default=None, gt=0, le=MAX_BROCHURE_PRICE_INR)
    custom_batch_dates: list[BrochureBatchDate] = Field(default_factory=list, max_length=12)
    group_size: int | None = Field(default=None, ge=1, le=500)
    custom_note: str | None = Field(default=None, max_length=1500)

    show_itinerary: bool = True
    show_inclusions: bool = True
    show_pickup_points: bool = True
    show_packing_list: bool = True
    show_batches: bool = True
    show_reviews: bool = True
    show_trust_badges: bool = True
    show_booking_qr: bool = True

    @field_validator("prepared_for", "custom_note", mode="before")
    @classmethod
    def strip_text(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value

    @field_validator("cover_image_url")
    @classmethod
    def validate_cover_image_url(cls, value: str | None) -> str | None:
        # https only: the server fetches this image while rendering.
        return validate_link(value, field_label="Cover image URL") or None

    @model_validator(mode="after")
    def validate_prices(self) -> "AdminBrochureRequest":
        if self.custom_original_price_inr is not None:
            if self.custom_price_inr is None:
                raise ValueError("customOriginalPriceInr requires customPriceInr.")
            if self.custom_original_price_inr <= self.custom_price_inr:
                raise ValueError("customOriginalPriceInr must be greater than customPriceInr.")
        return self
