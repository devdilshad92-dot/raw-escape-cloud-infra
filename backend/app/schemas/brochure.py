from datetime import date
from typing import Any, Literal

from pydantic import Field, field_validator, model_validator

from app.core.url_safety import validate_link
from app.schemas.public import CamelModel

# Every template can be saved as a trip's theme (uppercase in the database, lowercase as the
# template key). Magazine templates share magazine.html.j2; the classic three use brochure.html.j2.
BrochureTemplate = Literal[
    "emerald_expedition",
    "desert_royal",
    "alpine_snow",
    "editorial_heritage",
    "alpine_minimal",
    "midnight_expedition",
    "coastal_monsoon",
    "himalayan_sunrise",
    "misty_highlands",
    "nomad_journal",
]
MAGAZINE_TEMPLATES: tuple[str, ...] = (
    "emerald_expedition",
    "desert_royal",
    "alpine_snow",
    "coastal_monsoon",
    "himalayan_sunrise",
    "misty_highlands",
    "nomad_journal",
)
CLASSIC_TEMPLATES: tuple[str, ...] = ("editorial_heritage", "alpine_minimal", "midnight_expedition")
BROCHURE_TEMPLATES: tuple[str, ...] = MAGAZINE_TEMPLATES + CLASSIC_TEMPLATES

BrochureThemeValue = Literal[
    "EMERALD_EXPEDITION",
    "DESERT_ROYAL",
    "ALPINE_SNOW",
    "EDITORIAL_HERITAGE",
    "ALPINE_MINIMAL",
    "MIDNIGHT_EXPEDITION",
    "COASTAL_MONSOON",
    "HIMALAYAN_SUNRISE",
    "MISTY_HIGHLANDS",
    "NOMAD_JOURNAL",
]
BROCHURE_THEMES: tuple[str, ...] = tuple(key.upper() for key in BROCHURE_TEMPLATES)
BrochureCoverLayoutValue = Literal["FULL_BLEED", "EDITORIAL_COLLAGE"]
BrochureExportProfile = Literal["whatsapp", "standard", "print"]
BrochureIssueSeverity = Literal["blocking", "warning", "suggestion"]
DEFAULT_BROCHURE_THEME: BrochureThemeValue = "EMERALD_EXPEDITION"
DEFAULT_BROCHURE_COVER_LAYOUT: BrochureCoverLayoutValue = "EDITORIAL_COLLAGE"


def theme_template_key(theme: str | None) -> BrochureTemplate:
    """Map a saved trip theme (e.g. "DESERT_ROYAL") to its template key."""
    key = (theme or DEFAULT_BROCHURE_THEME).lower()
    return key if key in BROCHURE_TEMPLATES else "emerald_expedition"  # type: ignore[return-value]


# Vector icons the template can draw next to a highlight (see brochure/icons.py).
HighlightIcon = Literal[
    "mountain",
    "users",
    "calendar",
    "bed",
    "clock",
    "route",
    "sun",
    "snowflake",
    "compass",
    "tent",
    "camera",
    "utensils",
]
MAX_TRIP_HIGHLIGHTS = 6
MAX_HOTEL_DETAILS = 12
MAX_BROCHURE_TERMS = 30
MAX_BROCHURE_TERM_LENGTH = 400
MAX_BROCHURE_PHONES = 4


def _strip(value: object) -> object:
    return " ".join(value.split()) if isinstance(value, str) else value


class TripHighlightSchema(CamelModel):
    """One cover-ribbon fact, e.g. {icon: "mountain", label: "Max Altitude", value: "12,500 ft"}."""

    icon: HighlightIcon = "compass"
    label: str = Field(min_length=1, max_length=40)
    value: str = Field(min_length=1, max_length=60)

    _clean = field_validator("label", "value", mode="before")(_strip)


class HotelDetailSchema(CamelModel):
    city: str = Field(min_length=1, max_length=80)
    nights: int = Field(default=1, ge=0, le=30)
    property_name: str = Field(min_length=1, max_length=120)
    room_basis: str = Field(default="", max_length=80)

    _clean = field_validator("city", "property_name", "room_basis", mode="before")(_strip)


class BrochureSectionsSchema(CamelModel):
    """Which magazine brochure blocks a trip prints. Missing keys take these defaults."""

    highlights: bool = True
    itinerary: bool = True
    hotels: bool = True
    inclusions_exclusions: bool = True
    packing_list: bool = False
    pricing_and_qr: bool = True
    terms_and_cancellation: bool = True


def resolve_brochure_sections(raw: Any) -> BrochureSectionsSchema:
    """Stored map (or null) -> full section map; unknown or invalid keys are ignored."""
    if not isinstance(raw, dict):
        return BrochureSectionsSchema()
    known = BrochureSectionsSchema.model_fields
    clean: dict[str, bool] = {}
    for key, value in raw.items():
        if not isinstance(value, bool):
            continue
        snake = "".join(f"_{c.lower()}" if c.isupper() else c for c in key)
        if snake in known:
            clean[snake] = value
    return BrochureSectionsSchema(**clean)


def clean_trip_highlights(raw: Any) -> list[dict[str, Any]]:
    """Stored highlights -> valid camelCase rows; malformed legacy rows are dropped."""
    rows = []
    for item in raw or []:
        try:
            rows.append(TripHighlightSchema.model_validate(item).model_dump(by_alias=True))
        except ValueError:
            continue
    return rows[:MAX_TRIP_HIGHLIGHTS]


def clean_hotel_details(raw: Any) -> list[dict[str, Any]]:
    rows = []
    for item in raw or []:
        try:
            rows.append(HotelDetailSchema.model_validate(item).model_dump(by_alias=True))
        except ValueError:
            continue
    return rows[:MAX_HOTEL_DETAILS]


def clean_text_list(value: object) -> object:
    """Trim each line and drop blanks and repeats (terms, phone numbers)."""
    if not isinstance(value, list):
        return value
    seen: set[str] = set()
    out: list[object] = []
    for item in value:
        if isinstance(item, str):
            item = " ".join(item.split())
            if not item or item in seen:
                continue
            seen.add(item)
        out.append(item)
    return out


class BrochureCancellationPolicySchema(CamelModel):
    intro: str = Field(default="", max_length=600)
    items: list[str] = Field(default_factory=list, max_length=20)

    _clean_intro = field_validator("intro", mode="before")(_strip)
    _clean_items = field_validator("items", mode="before")(clean_text_list)

    @field_validator("items")
    @classmethod
    def limit_item_length(cls, items: list[str]) -> list[str]:
        for item in items:
            if len(item) > MAX_BROCHURE_TERM_LENGTH:
                raise ValueError(
                    f"Policy points must be {MAX_BROCHURE_TERM_LENGTH} characters or fewer."
                )
        return items


def resolve_brochure_cancellation_policy(raw: Any) -> BrochureCancellationPolicySchema | None:
    if not isinstance(raw, dict):
        return None
    try:
        policy = BrochureCancellationPolicySchema.model_validate(raw)
    except ValueError:
        return None
    return policy if policy.intro or policy.items else None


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

    # null uses the trip's saved theme / cover layout.
    template: BrochureTemplate | None = None
    cover_layout: BrochureCoverLayoutValue | None = None
    export_profile: BrochureExportProfile = "standard"
    accent_color_hex: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")
    cover_image_url: str | None = Field(default=None, max_length=500)
    prepared_for: str | None = Field(default=None, max_length=120)
    custom_price_inr: int | None = Field(default=None, ge=0, le=MAX_BROCHURE_PRICE_INR)
    custom_original_price_inr: int | None = Field(default=None, gt=0, le=MAX_BROCHURE_PRICE_INR)
    custom_batch_dates: list[BrochureBatchDate] = Field(default_factory=list, max_length=12)
    group_size: int | None = Field(default=None, ge=1, le=500)
    custom_note: str | None = Field(default=None, max_length=1500)
    # Printed on personalised quotes: "Quote valid until 31 Jan 2027".
    quote_valid_until: date | None = None
    # Cover copy for this render only; null uses the trip's brochure tagline / route label.
    cover_tagline: str | None = Field(default=None, max_length=200)
    route_label: str | None = Field(default=None, max_length=200)
    # Logo watermark behind the itinerary: off, or an opacity overriding the site default.
    show_watermark: bool = True
    watermark_opacity: float | None = Field(default=None, ge=0, le=0.3)

    # Section toggles: null uses the trip's saved brochure sections.
    show_highlights: bool | None = None
    show_itinerary: bool | None = None
    show_hotels: bool | None = None
    show_inclusions: bool | None = None
    show_packing_list: bool | None = None
    show_pricing: bool | None = None
    show_terms: bool | None = None
    show_booking_qr: bool | None = None
    # Studio-only extras (always on unless switched off here).
    show_pickup_points: bool = True
    show_batches: bool = True
    show_reviews: bool = True
    show_trust_badges: bool = True

    @field_validator("prepared_for", "custom_note", "cover_tagline", "route_label", mode="before")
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


class BrochureIssue(CamelModel):
    """One preflight finding for trip staff before sending a brochure."""

    code: str
    severity: BrochureIssueSeverity
    message: str
    section: str


class BrochureCheckResponse(CamelModel):
    """Preflight check result; `canExport` is false only when a blocking issue exists."""

    issues: list[BrochureIssue]
    can_export: bool
