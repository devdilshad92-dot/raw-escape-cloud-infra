import uuid
from datetime import date, datetime
from typing import Any, Literal, get_args

from pydantic import Field, field_validator, model_validator

from app.core.url_safety import validate_link
from app.schemas.public import CamelModel

# Every template can be saved as a trip's theme (uppercase in the database, lowercase as the
# template key). Magazine templates share magazine.html.j2, the classic three use brochure.html.j2
# and Signature is assembled from the section files in templates/signature/.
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
    "signature_editorial",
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
SIGNATURE_TEMPLATES: tuple[str, ...] = ("signature_editorial",)
BROCHURE_TEMPLATES: tuple[str, ...] = MAGAZINE_TEMPLATES + CLASSIC_TEMPLATES + SIGNATURE_TEMPLATES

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
    "SIGNATURE_EDITORIAL",
]
BROCHURE_THEMES: tuple[str, ...] = tuple(key.upper() for key in BROCHURE_TEMPLATES)
BrochureCoverLayoutValue = Literal["FULL_BLEED", "EDITORIAL_COLLAGE"]
BrochureExportProfile = Literal["whatsapp", "standard", "print"]
# "auto" picks by the number of days.
ItineraryDensity = Literal["auto", "editorial", "compact"]
ImageQualityRating = Literal["excellent", "good", "acceptable", "limited", "low"]
# How much of a stay a customer may see. The internal property name is never printed.
HotelDisclosure = Literal["CATEGORY_ONLY", "INDICATIVE", "CONFIRMED"]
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


# The Signature pages staff can reorder. The cover and the journey always open the document and
# the closing page always ends it.
BrochureSectionKey = Literal[
    "moments", "itinerary", "stays", "inclusions", "investment", "essentials", "terms"
]
DEFAULT_SECTION_ORDER: tuple[BrochureSectionKey, ...] = get_args(BrochureSectionKey)


def resolve_section_order(order: list[BrochureSectionKey] | None) -> list[BrochureSectionKey]:
    """The chosen order, followed by any section it does not mention."""
    chosen = list(order or [])
    return chosen + [key for key in DEFAULT_SECTION_ORDER if key not in chosen]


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
    # Staff reference only. Brochures print `display_name`, never this.
    property_name: str = Field(default="", max_length=120)
    room_basis: str = Field(default="", max_length=80)
    disclosure: HotelDisclosure = "CATEGORY_ONLY"
    # Approved customer-facing details.
    display_name: str = Field(default="", max_length=120)
    property_category: str = Field(default="", max_length=60)
    meal_plan: str = Field(default="", max_length=60)
    amenities: list[str] = Field(default_factory=list, max_length=8)
    # Printed only when the disclosure allows the property to be identified.
    description: str = Field(default="", max_length=300)
    image_url: str | None = Field(default=None, max_length=500)
    # Printed only for confirmed stays.
    check_in: str = Field(default="", max_length=20)
    check_out: str = Field(default="", max_length=20)

    _clean = field_validator(
        "city",
        "property_name",
        "room_basis",
        "display_name",
        "property_category",
        "meal_plan",
        "description",
        "check_in",
        "check_out",
        mode="before",
    )(_strip)

    @field_validator("amenities")
    @classmethod
    def clean_amenities(cls, items: list[str]) -> list[str]:
        cleaned = [" ".join(item.split()) for item in items]
        if any(len(item) > 40 for item in cleaned):
            raise ValueError("Each amenity must be 40 characters or fewer.")
        return list(dict.fromkeys(item for item in cleaned if item))

    @field_validator("image_url")
    @classmethod
    def validate_image_url(cls, value: str | None) -> str | None:
        return validate_link(value, allow_relative=True, field_label="Hotel photo URL") or None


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
    """Every stored field, for admin screens only. Brochures use `public_hotel_rows`."""
    rows = []
    for item in raw or []:
        try:
            rows.append(HotelDetailSchema.model_validate(item).model_dump(by_alias=True))
        except ValueError:
            continue
    return rows[:MAX_HOTEL_DETAILS]


def public_hotel_rows(raw: Any) -> list[dict[str, Any]]:
    """Stays as a customer may see them.

    The internal property name is left out of every row. A named disclosure without an approved
    display name is treated as category only, so nothing internal can stand in for it.
    """
    rows = []
    for item in raw or []:
        try:
            hotel = HotelDetailSchema.model_validate(item)
        except ValueError:
            continue
        named = hotel.disclosure != "CATEGORY_ONLY" and bool(hotel.display_name)
        confirmed = named and hotel.disclosure == "CONFIRMED"
        rows.append(
            {
                "city": hotel.city,
                "nights": hotel.nights,
                "category": hotel.property_category,
                "room_basis": hotel.room_basis,
                "meal_plan": hotel.meal_plan,
                "amenities": hotel.amenities,
                "name": hotel.display_name if named else "",
                "description": hotel.description if named else "",
                "image_url": hotel.image_url if named else None,
                "check_in": hotel.check_in if confirmed else "",
                "check_out": hotel.check_out if confirmed else "",
                "indicative": named and not confirmed,
                "confirmed": confirmed,
            }
        )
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


class BrochureCopySchema(CamelModel):
    """Headings and closing lines of the Signature brochure. Blank values use the defaults."""

    # Small line on the cover; blank prints the site title.
    collection_label: str = Field(default="", max_length=60)
    intro_heading: str = Field(default="The journey", max_length=80)
    moments_heading: str = Field(default="Moments along the way", max_length=80)
    itinerary_heading: str = Field(default="Day by day", max_length=80)
    stays_heading: str = Field(default="Where you stay", max_length=80)
    inclusions_heading: str = Field(default="What is included", max_length=80)
    investment_heading: str = Field(default="Price and dates", max_length=80)
    essentials_heading: str = Field(default="Before you travel", max_length=80)
    terms_heading: str = Field(default="Terms and cancellation", max_length=80)
    closing_heading: str = Field(default="Join us on the trail", max_length=80)
    closing_text: str = Field(default="", max_length=240)
    # Cover line for each kind of client; ordinary brochures print none.
    college_label: str = Field(default="For colleges and student groups", max_length=60)
    corporate_label: str = Field(default="For company teams", max_length=60)
    private_label: str = Field(default="Private expedition", max_length=60)
    price_tiers_heading: str = Field(default="Group prices", max_length=80)
    similar_property_note: str = Field(
        default="Named properties are indicative. A similar property may be confirmed.",
        max_length=200,
    )

    @model_validator(mode="before")
    @classmethod
    def blanks_use_defaults(cls, data: Any) -> Any:
        if not isinstance(data, dict):
            return data
        cleaned = {key: _strip(value) for key, value in data.items()}
        return {key: value for key, value in cleaned.items() if value not in ("", None)}


def resolve_brochure_copy(raw: Any) -> BrochureCopySchema:
    """Stored brochure copy, or the defaults when missing or no longer valid."""
    if isinstance(raw, dict):
        try:
            return BrochureCopySchema.model_validate(raw)
        except ValueError:
            pass
    return BrochureCopySchema()


MAX_HANDBOOK_NOTES = 12
MAX_HANDBOOK_CONTACTS = 6


class HandbookContactSchema(CamelModel):
    label: str = Field(min_length=1, max_length=60)
    phone: str = Field(min_length=3, max_length=32, pattern=r"^[0-9+()\- ]+$")

    _clean = field_validator("label", "phone", mode="before")(_strip)


class HandbookCopySchema(CamelModel):
    """Wording of the travel handbook. Safety notes and emergency numbers have no defaults: a
    made-up one could be wrong when it matters."""

    title: str = Field(default="Travel handbook", max_length=60)
    intro: str = Field(default="", max_length=600)
    overview_heading: str = Field(default="Your trip at a glance", max_length=80)
    travellers_heading: str = Field(default="Travellers", max_length=80)
    reach_heading: str = Field(default="Getting there", max_length=80)
    safety_heading: str = Field(default="Safety and help", max_length=80)
    safety_notes: list[str] = Field(default_factory=list, max_length=MAX_HANDBOOK_NOTES)
    emergency_contacts: list[HandbookContactSchema] = Field(
        default_factory=list, max_length=MAX_HANDBOOK_CONTACTS
    )

    @model_validator(mode="before")
    @classmethod
    def blanks_use_defaults(cls, data: Any) -> Any:
        if not isinstance(data, dict):
            return data
        cleaned = {
            key: clean_text_list(value) if isinstance(value, list) else _strip(value)
            for key, value in data.items()
            if key not in ("emergencyContacts", "emergency_contacts")
        }
        if isinstance(data.get("intro"), str):
            cleaned["intro"] = data["intro"].strip()  # its line breaks are paragraphs
        contacts = data.get("emergencyContacts", data.get("emergency_contacts"))
        if contacts is not None:
            cleaned["emergencyContacts"] = contacts
        return {key: value for key, value in cleaned.items() if value not in ("", None)}

    @field_validator("safety_notes")
    @classmethod
    def limit_note_length(cls, notes: list[str]) -> list[str]:
        if any(len(note) > 300 for note in notes):
            raise ValueError("Each safety note must be 300 characters or fewer.")
        return notes


def resolve_handbook_copy(raw: Any) -> HandbookCopySchema:
    """Stored handbook wording, or the defaults when missing or no longer valid."""
    if isinstance(raw, dict):
        try:
            return HandbookCopySchema.model_validate(raw)
        except ValueError:
            pass
    return HandbookCopySchema()


MAX_BROCHURE_PRICE_INR = 10_000_000


class FocalPoint(CamelModel):
    """Point of a photo that crops keep in view, as fractions from the top left."""

    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)


# Who the document is for. The printed words come from the CMS brochure copy.
BrochureAudience = Literal["retail", "college", "corporate", "private"]
MAX_PRICE_TIERS = 6


class BrochurePriceTier(CamelModel):
    """Price per person once a group reaches this size."""

    min_people: int = Field(ge=1, le=500)
    price_inr: int = Field(gt=0, le=MAX_BROCHURE_PRICE_INR)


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
    # For this document only; null uses the focal point saved in the media library.
    cover_focal_point: FocalPoint | None = None
    itinerary_density: ItineraryDensity = "auto"
    prepared_for: str | None = Field(default=None, max_length=120)
    custom_price_inr: int | None = Field(default=None, ge=0, le=MAX_BROCHURE_PRICE_INR)
    custom_original_price_inr: int | None = Field(default=None, gt=0, le=MAX_BROCHURE_PRICE_INR)
    custom_batch_dates: list[BrochureBatchDate] = Field(default_factory=list, max_length=12)
    group_size: int | None = Field(default=None, ge=1, le=500)
    audience: BrochureAudience | None = None
    # The college's or company's logo, printed beside its name on the cover.
    client_logo_url: str | None = Field(default=None, max_length=500)
    price_tiers: list[BrochurePriceTier] = Field(default_factory=list, max_length=MAX_PRICE_TIERS)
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
    # Signature only; the other designs keep their fixed page order.
    section_order: list[BrochureSectionKey] | None = Field(
        default=None, max_length=len(DEFAULT_SECTION_ORDER)
    )

    @field_validator("section_order")
    @classmethod
    def validate_section_order(
        cls, value: list[BrochureSectionKey] | None
    ) -> list[BrochureSectionKey] | None:
        if value and len(set(value)) != len(value):
            raise ValueError("Each section can be listed only once.")
        return value or None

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

    @field_validator("client_logo_url")
    @classmethod
    def validate_client_logo_url(cls, value: str | None) -> str | None:
        return validate_link(value, field_label="Client logo URL") or None

    @model_validator(mode="after")
    def validate_price_tiers(self) -> "AdminBrochureRequest":
        if not self.price_tiers:
            return self
        if self.custom_price_inr is not None:
            raise ValueError("Use either one quoted price or group price tiers, not both.")
        sizes = [tier.min_people for tier in self.price_tiers]
        if sizes != sorted(set(sizes)):
            raise ValueError("Price tiers must start at different group sizes, smallest first.")
        if self.group_size is not None and self.group_size < sizes[0]:
            raise ValueError("The group is smaller than the first price tier.")
        return self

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


class BrochureImageQuality(CamelModel):
    """Print resolution of one photo at the size and crop it is printed."""

    placement: str
    url: str
    width: int | None
    height: int | None
    # Null when the photo is not in the media library, so its size is unknown.
    effective_dpi: int | None
    rating: ImageQualityRating | None


class BrochureCheckResponse(CamelModel):
    """Preflight check result; `canExport` is false only when a blocking issue exists."""

    issues: list[BrochureIssue]
    can_export: bool
    images: list[BrochureImageQuality] = Field(default_factory=list)


class BrochureDraftSaveRequest(CamelModel):
    name: str = Field(min_length=2, max_length=80)
    config: AdminBrochureRequest

    _clean_name = field_validator("name", mode="before")(_strip)


class BrochureDraftUpdateRequest(BrochureDraftSaveRequest):
    # The version on the editor's screen, so two people cannot overwrite each other unseen.
    version: int = Field(ge=1)


class BrochureRevision(CamelModel):
    version: int
    config: dict[str, Any]
    saved_at: datetime


class BrochureDraftResponse(CamelModel):
    history: list[BrochureRevision] = Field(default_factory=list)
    id: uuid.UUID
    name: str
    config: dict[str, Any]
    version: int
    updated_by_name: str | None
    updated_at: datetime


MAX_BROCHURE_LINK_DAYS = 90


class BrochureLinkCreateRequest(CamelModel):
    config: AdminBrochureRequest
    valid_days: int = Field(default=14, ge=1, le=MAX_BROCHURE_LINK_DAYS)
    # The enquiry this brochure answers, so its later steps can be reported together.
    lead_id: uuid.UUID | None = None


class BrochureLinkResponse(CamelModel):
    id: uuid.UUID
    prepared_for: str | None
    state: Literal["ACTIVE", "EXPIRED", "REVOKED"]
    expires_at: datetime
    created_at: datetime
    created_by_name: str | None
    has_enquiry: bool
    open_count: int
    download_count: int
    last_opened_at: datetime | None


class BrochureLinkCreatedResponse(BrochureLinkResponse):
    # Shown once: the server keeps only a hash of the token.
    path: str


class BrochureLinkTokenRequest(CamelModel):
    token: str = Field(min_length=20, max_length=100)


class PublicBrochureLinkResponse(CamelModel):
    trip_title: str
    prepared_for: str | None
    expires_at: datetime
    size_bytes: int
