import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Literal
from urllib.parse import urlsplit

from pydantic import AwareDatetime, Field, field_validator, model_validator

from app.core.url_safety import validate_link
from app.models.settings import (
    DEFAULT_LEAD_POPUP_BADGE,
    DEFAULT_LEAD_POPUP_CTA,
    DEFAULT_LEAD_POPUP_SUBTITLE,
    DEFAULT_LEAD_POPUP_TITLE,
)
from app.schemas.availability import CoordinatorWarning
from app.schemas.booking import TravelerCreateSchema
from app.schemas.brochure import (
    DEFAULT_BROCHURE_COVER_LAYOUT,
    DEFAULT_BROCHURE_THEME,
    MAX_BROCHURE_PHONES,
    MAX_BROCHURE_TERM_LENGTH,
    MAX_BROCHURE_TERMS,
    MAX_HOTEL_DETAILS,
    MAX_TRIP_HIGHLIGHTS,
    BrochureCancellationPolicySchema,
    BrochureCopySchema,
    BrochureCoverLayoutValue,
    BrochureSectionsSchema,
    BrochureThemeValue,
    HandbookCopySchema,
    HotelDetailSchema,
    TripHighlightSchema,
    clean_text_list,
)
from app.schemas.public import (
    HERO_AUTOPLAY_MAX_MS,
    HERO_AUTOPLAY_MIN_MS,
    MAX_CANCELLATION_POLICY_LENGTH,
    MAX_GEAR_ITEMS,
    MAX_HERO_SLIDES,
    MAX_TRIP_PACKAGES,
    MAX_TRIP_TAG_LIST,
    MAX_VIBE_BADGES,
    AltitudeScaleSchema,
    AnimationPreset,
    BatchDiscoverySchema,
    BeginnerGuideSchema,
    CamelModel,
    CostSplitterSchema,
    DepartureHubSchema,
    EnquiryPageSchema,
    GalleryImageSchema,
    GearAddonSchema,
    GearItemInputSchema,
    GearItemSchema,
    GearSelectionSchema,
    HeroSlideSchema,
    HowToReachSchema,
    ItineraryDaySchema,
    LandingSectionConfigSchema,
    LiveWeatherSchema,
    NavigationConfigSchema,
    PackingCategorySchema,
    PickupPointSchema,
    PostBookingAddonsSchema,
    ReadinessCheckSchema,
    SectionCopySchema,
    SectionLayout,
    SocialLinkSchema,
    TrekComparisonSchema,
    TripAvailabilityStatus,
    TripPackageInputSchema,
    TripPackageSchema,
    VibeBadge,
    WhatsAppTemplatesSchema,
    check_unique_gear_lines,
    clean_cancellation_policy,
    clean_tag_list,
    clean_vibe_badges,
    group_flat_packing_items,
    with_gear_ids,
    with_package_ids,
)

_HTTPS_URL_PATTERN = r"^https://\S+$"
# Images may also be local-dev uploads served by the backend at /media (see carousel uploads).
_IMAGE_URL_PATTERN = r"^(https://\S+|/media/[A-Za-z0-9/_.-]+)$"


class SocialGalleryHeaderSchema(CamelModel):
    """Section copy for the landing page social gallery; photos are managed separately."""

    heading: str = Field(min_length=1, max_length=160)
    subtitle: str = Field(default="", max_length=300)
    cta_label: str = Field(default="", max_length=80)
    cta_url: str = Field(default="", max_length=500)

    @field_validator("cta_url")
    @classmethod
    def validate_cta_url(cls, value: str) -> str:
        return validate_link(
            value, allow_relative=True, allow_anchor=True, field_label="Gallery CTA URL"
        ) or ""


BrochureDisplayMode = Literal["ALL", "RECOMMENDED_PLUS_ALTERNATIVES", "SINGLE"]


class BrochurePresentationSchema(CamelModel):
    """Display mode and density settings for the trip page Brochure section."""

    display_mode: BrochureDisplayMode = "ALL"
    alternatives_count: int = Field(3, ge=1, le=6)
    show_edition_descriptions: bool = False


class BrochureSectionCopySchema(CamelModel):
    """Optional overrides for the trip page Brochure section; blank strings clear to None."""

    heading: str | None = Field(default=None, max_length=60)
    description: str | None = Field(default=None, max_length=300)
    download_label: str | None = Field(default=None, max_length=60)
    trip_design_label: str | None = Field(default=None, max_length=60)
    eyebrow: str | None = Field(default=None, max_length=60)
    alternatives_label: str | None = Field(default=None, max_length=60)
    view_all_label: str | None = Field(default=None, max_length=60)
    notice: str | None = Field(default=None, max_length=200)

    @field_validator(
        "heading",
        "description",
        "download_label",
        "trip_design_label",
        "eyebrow",
        "alternatives_label",
        "view_all_label",
        "notice",
        mode="before",
    )
    @classmethod
    def strip_or_none(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        return value


class _AdminSettingsFields(CamelModel):
    """Site settings fields shared by the update request and the response."""

    site_title: str = Field(min_length=1, max_length=120)
    tagline: str = Field(default="", max_length=200)
    logo_url: str | None = Field(default=None, max_length=500)
    footer_summary: str = Field(default="", max_length=1000)
    whatsapp_url: str | None = Field(default=None, max_length=500)
    contact_email: str | None = Field(default=None, max_length=255)
    contact_phone: str | None = Field(default=None, max_length=40)
    social_links: list[SocialLinkSchema] = Field(default_factory=list)

    announcement_message: str | None = Field(default=None, max_length=300)
    announcement_cta_label: str | None = Field(default=None, max_length=80)
    announcement_cta_href: str | None = Field(default=None, max_length=300)
    announcement_visible: bool = False

    hero_headline: str | None = Field(default=None, max_length=240)
    hero_subheadline: str | None = Field(default=None, max_length=1000)
    hero_image_url: str | None = Field(default=None, max_length=500)
    hero_image_alt: str | None = Field(default=None, max_length=300)
    hero_cta_label: str | None = Field(default=None, max_length=80)
    hero_cta_href: str | None = Field(default=None, max_length=300)

    sections_config: list[LandingSectionConfigSchema] = Field(default_factory=list)
    social_gallery: SocialGalleryHeaderSchema | None = None
    trust_badges: list[str] = Field(default_factory=list)
    # Send null to hide the guide.
    beginner_guide: BeginnerGuideSchema | None = None
    # Omit or send null to keep the default menu.
    navigation: NavigationConfigSchema | None = None
    # Omit or send null to keep the default homepage batch controls.
    batch_discovery: BatchDiscoverySchema | None = None
    # Omit or send null to keep the default trek comparison settings.
    trek_comparison: TrekComparisonSchema | None = None
    # Omit or send null to keep the defaults (add-ons after booking switched off).
    post_booking_addons: PostBookingAddonsSchema | None = None
    # Omit or send null to keep the default readiness quiz.
    readiness_check: ReadinessCheckSchema | None = None
    # Omit or send null to keep the default weather card settings.
    live_weather: LiveWeatherSchema | None = None
    # Omit or send null to keep the default cost splitter settings.
    cost_splitter: CostSplitterSchema | None = None
    # Omit or send null to keep the default booking-pass hub settings.
    departure_hub: DepartureHubSchema | None = None
    # Omit or send null to keep the default altitude landmark scale.
    altitude_scale: AltitudeScaleSchema | None = None
    enable_squad_referrals: bool = True
    referral_discount_inr: int = Field(default=250, ge=0, le=50000)
    whatsapp_templates: WhatsAppTemplatesSchema | None = None
    # Site-wide motion level: NONE, SUBTLE or CINEMATIC.
    animation_preset: AnimationPreset = "CINEMATIC"
    # Hero carousel slides in display order; empty keeps the single hero above.
    hero_slides: list[HeroSlideSchema] = Field(default_factory=list)
    # Milliseconds per hero slide; 0 turns autoplay off.
    hero_autoplay_ms: int = 5000
    stories_layout: SectionLayout = "CAROUSEL"
    gallery_layout: SectionLayout = "CAROUSEL"
    # Lead concierge popup and /enquire page.
    lead_popup_enabled: bool = True
    lead_popup_delay_seconds: int = Field(default=6, ge=0, le=120)
    lead_popup_badge: str = Field(default=DEFAULT_LEAD_POPUP_BADGE, min_length=1, max_length=40)
    lead_popup_title: str = Field(default=DEFAULT_LEAD_POPUP_TITLE, min_length=1, max_length=120)
    lead_popup_subtitle: str = Field(default=DEFAULT_LEAD_POPUP_SUBTITLE, max_length=300)
    lead_popup_cta_label: str = Field(default=DEFAULT_LEAD_POPUP_CTA, min_length=1, max_length=40)
    # Omit or send null to keep the default /enquire copy.
    enquiry_page: EnquiryPageSchema | None = None
    # Omit or send null to keep the default section headings.
    section_copy: SectionCopySchema | None = None
    # Push each new lead to a Google Apps Script web app (script.google.com).
    enable_google_sheets_sync: bool = False
    google_sheets_webhook_url: str | None = Field(default=None, max_length=500)
    # Brochure branding printed on every trip PDF.
    brochure_terms_and_conditions: list[str] = Field(
        default_factory=list, max_length=MAX_BROCHURE_TERMS
    )
    brochure_cancellation_policy: BrochureCancellationPolicySchema | None = None
    # Omit or send null to keep the default Signature brochure headings.
    brochure_copy: BrochureCopySchema | None = None
    # Omit or send null to keep the default travel handbook wording.
    handbook_copy: HandbookCopySchema | None = None
    brochure_phones: list[str] = Field(default_factory=list, max_length=MAX_BROCHURE_PHONES)
    brochure_email: str | None = Field(default=None, max_length=255)
    brochure_website: str | None = Field(default=None, max_length=255)
    brochure_watermark_opacity: float = Field(default=0.06, ge=0, le=0.3)
    # Recommended brochure edition, shown with the badge label in every template picker.
    featured_brochure_template: BrochureThemeValue = DEFAULT_BROCHURE_THEME
    featured_brochure_badge_label: str = Field(default="Top Pick", min_length=1, max_length=40)
    # Trip page "Trip Brochure" section controls; null keeps today's picker list / defaults.
    brochure_section_enabled: bool = True
    brochure_picker_templates: list[BrochureThemeValue] | None = None
    brochure_section_copy: BrochureSectionCopySchema | None = None
    brochure_presentation: BrochurePresentationSchema | None = None

    _brochure_lists = field_validator(
        "brochure_terms_and_conditions", "brochure_phones", mode="before"
    )(clean_text_list)

    @field_validator("brochure_picker_templates")
    @classmethod
    def unique_picker_templates(
        cls, value: list[BrochureThemeValue] | None
    ) -> list[BrochureThemeValue] | None:
        if value is not None and len(set(value)) != len(value):
            raise ValueError("Each brochure edition can be listed once.")
        return value

    @field_validator("featured_brochure_badge_label", mode="before")
    @classmethod
    def collapse_badge_label(cls, value: object) -> object:
        return " ".join(value.split()) if isinstance(value, str) else value

    @field_validator("brochure_terms_and_conditions")
    @classmethod
    def limit_term_length(cls, terms: list[str]) -> list[str]:
        for term in terms:
            if len(term) > MAX_BROCHURE_TERM_LENGTH:
                raise ValueError(
                    f"Each brochure term must be {MAX_BROCHURE_TERM_LENGTH} characters or fewer."
                )
        return terms

    @field_validator("brochure_phones")
    @classmethod
    def limit_phone_length(cls, phones: list[str]) -> list[str]:
        for phone in phones:
            if len(phone) > 40:
                raise ValueError("Each brochure phone number must be 40 characters or fewer.")
        return phones


MAX_TRUST_BADGES = 8
MAX_TRUST_BADGE_LENGTH = 80


class AdminSettingsUpdateRequest(_AdminSettingsFields):
    """Update payload for global site settings, hero, announcement, and landing layout.

    Link and image fields are allow-listed because they are rendered as `href`/`src` on the
    public site. Validation applies to input only, so a legacy stored value never blocks
    administrators from loading and fixing settings.
    """

    # Write-only: omit or send null to keep the stored secret, "" to remove it.
    social_webhook_secret: str | None = Field(default=None, max_length=128)

    @field_validator("social_webhook_secret")
    @classmethod
    def validate_social_webhook_secret(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return value
        value = value.strip()
        if len(value) < 24 or any(ch.isspace() for ch in value):
            raise ValueError("The social webhook secret must be at least 24 characters, no spaces.")
        return value

    @field_validator("google_sheets_webhook_url")
    @classmethod
    def validate_google_sheets_url(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        url = urlsplit(value.strip())
        # Only Apps Script web apps: the backend posts lead data here, so no arbitrary hosts.
        if (
            url.scheme != "https"
            or url.hostname != "script.google.com"
            or url.port is not None
            or not url.path.startswith("/macros/s/")
            or url.username
            or url.password
        ):
            raise ValueError(
                "Use the Google Apps Script web app URL "
                "(https://script.google.com/macros/s/.../exec)."
            )
        return url.geturl()

    @model_validator(mode="after")
    def validate_sheets_sync(self) -> "AdminSettingsUpdateRequest":
        if self.enable_google_sheets_sync and not self.google_sheets_webhook_url:
            raise ValueError("Add the Google Sheets web app URL before turning sync on.")
        return self

    @model_validator(mode="after")
    def validate_featured_in_picker(self) -> "AdminSettingsUpdateRequest":
        if (
            self.brochure_section_enabled
            and isinstance(self.brochure_picker_templates, list)
            and self.featured_brochure_template not in self.brochure_picker_templates
        ):
            raise ValueError("The Top Pick edition must be one customers can pick.")
        return self

    @field_validator("whatsapp_url")
    @classmethod
    def validate_whatsapp_url(cls, value: str | None) -> str | None:
        return validate_link(value, field_label="WhatsApp URL") or None

    @field_validator("brochure_website")
    @classmethod
    def validate_brochure_website(cls, value: str | None) -> str | None:
        # Printed as a clickable link in every brochure.
        return validate_link(value, field_label="Brochure website") or None

    @field_validator("logo_url", "hero_image_url")
    @classmethod
    def validate_image_url(cls, value: str | None) -> str | None:
        return validate_link(value, allow_relative=True, field_label="Image URL") or None

    @field_validator("announcement_cta_href", "hero_cta_href")
    @classmethod
    def validate_cta_href(cls, value: str | None) -> str | None:
        return (
            validate_link(value, allow_relative=True, allow_anchor=True, field_label="CTA link")
            or None
        )

    @field_validator("trust_badges")
    @classmethod
    def validate_trust_badges(cls, badges: list[str]) -> list[str]:
        cleaned: list[str] = []
        seen: set[str] = set()
        for raw in badges:
            label = " ".join(raw.split())
            if not label:
                raise ValueError("Trust badges cannot be blank.")
            if len(label) > MAX_TRUST_BADGE_LENGTH:
                raise ValueError(
                    f"Trust badges must be at most {MAX_TRUST_BADGE_LENGTH} characters."
                )
            if label.casefold() in seen:
                raise ValueError(f"Duplicate trust badge: {label}.")
            seen.add(label.casefold())
            cleaned.append(label)
        if len(cleaned) > MAX_TRUST_BADGES:
            raise ValueError(f"At most {MAX_TRUST_BADGES} trust badges are allowed.")
        return cleaned

    @field_validator("hero_slides")
    @classmethod
    def validate_hero_slides(cls, slides: list[HeroSlideSchema]) -> list[HeroSlideSchema]:
        if len(slides) > MAX_HERO_SLIDES:
            raise ValueError(f"At most {MAX_HERO_SLIDES} hero slides are allowed.")
        seen: set[str] = set()
        for index, slide in enumerate(slides, start=1):
            if slide.id in seen:
                raise ValueError(f"Hero slide {index} repeats the id {slide.id}.")
            seen.add(slide.id)
            slide.image_url = (
                validate_link(
                    slide.image_url, allow_relative=True, field_label=f"Hero slide {index} image"
                )
                or ""
            )
            if not slide.image_url:
                raise ValueError(f"Hero slide {index} needs an image.")
            for which in ("primary", "secondary"):
                href = getattr(slide, f"{which}_cta_href")
                if href:
                    setattr(
                        slide,
                        f"{which}_cta_href",
                        validate_link(
                            href,
                            allow_relative=True,
                            allow_anchor=True,
                            field_label=f"Hero slide {index} {which} button link",
                        )
                        or "",
                    )
        return slides

    @field_validator("hero_autoplay_ms")
    @classmethod
    def validate_hero_autoplay(cls, value: int) -> int:
        if value != 0 and not HERO_AUTOPLAY_MIN_MS <= value <= HERO_AUTOPLAY_MAX_MS:
            raise ValueError(
                f"Hero autoplay must be 0 (off) or between {HERO_AUTOPLAY_MIN_MS} and "
                f"{HERO_AUTOPLAY_MAX_MS} milliseconds."
            )
        return value

    @field_validator("social_links")
    @classmethod
    def validate_social_links(cls, links: list[SocialLinkSchema]) -> list[SocialLinkSchema]:
        for link in links:
            link.url = validate_link(link.url, field_label=f"{link.label} link") or ""
            if not link.url:
                raise ValueError(f"{link.label} link URL is required.")
        return links


class AdminSettingsResponse(_AdminSettingsFields):
    id: int
    # The secret itself is never returned; this says whether one is stored.
    social_webhook_secret_set: bool = False
    updated_at: datetime


class OnlineBookingStatusResponse(CamelModel):
    enabled: bool
    message: str | None = None
    razorpay_configured: bool = False
    online_payments_paused: bool = False
    promo_codes_paused: bool = False
    squad_referrals_paused: bool = False
    group_discounts_paused: bool = False
    loyalty_paused: bool = False
    travel_credit_paused: bool = False


class PausesUpdateRequest(CamelModel):
    """Only the pauses sent are changed."""

    online_payments_paused: bool | None = None
    promo_codes_paused: bool | None = None
    squad_referrals_paused: bool | None = None
    group_discounts_paused: bool | None = None
    loyalty_paused: bool | None = None
    travel_credit_paused: bool | None = None


class OnlineBookingStatusUpdateRequest(CamelModel):
    enabled: bool
    message: str | None = Field(default=None, max_length=300)

    @field_validator("message", mode="before")
    @classmethod
    def clean_message(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        return value


class AdminSocialGalleryItemCreateRequest(CamelModel):
    image_url: str = Field(min_length=9, max_length=500, pattern=_IMAGE_URL_PATTERN)
    image_alt: str = Field(min_length=1, max_length=300)
    caption: str = Field(default="", max_length=300)
    post_url: str = Field(min_length=9, max_length=500, pattern=_HTTPS_URL_PATTERN)
    display_order: int = Field(default=0, ge=0)
    is_active: bool = True


class AdminSocialGalleryItemUpdateRequest(CamelModel):
    image_url: str | None = Field(
        default=None, min_length=9, max_length=500, pattern=_IMAGE_URL_PATTERN
    )
    image_alt: str | None = Field(default=None, min_length=1, max_length=300)
    caption: str | None = Field(default=None, max_length=300)
    post_url: str | None = Field(
        default=None, min_length=9, max_length=500, pattern=_HTTPS_URL_PATTERN
    )
    display_order: int | None = Field(default=None, ge=0)
    is_active: bool | None = None

    @model_validator(mode="after")
    def reject_explicit_nulls(self) -> "AdminSocialGalleryItemUpdateRequest":
        for field in self.model_fields_set:
            if getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null.")
        return self


class AdminSocialGalleryItemResponse(CamelModel):
    id: uuid.UUID
    image_url: str
    image_alt: str
    caption: str
    post_url: str
    display_order: int
    is_active: bool
    created_at: datetime
    updated_at: datetime


class AdminReviewCreateRequest(CamelModel):
    author_name: str = Field(min_length=1, max_length=120)
    trip_title: str = Field(default="", max_length=200)
    rating: int = Field(ge=1, le=5)
    comment: str = Field(min_length=1, max_length=1000)
    is_verified: bool = False
    is_active: bool = True
    sort_order: int = Field(default=0, ge=0)

    # Strip before length checks so whitespace-only values fail min_length.
    @field_validator("author_name", "trip_title", "comment", mode="before")
    @classmethod
    def strip_text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class AdminReviewUpdateRequest(CamelModel):
    author_name: str | None = Field(default=None, min_length=1, max_length=120)
    trip_title: str | None = Field(default=None, max_length=200)
    rating: int | None = Field(default=None, ge=1, le=5)
    comment: str | None = Field(default=None, min_length=1, max_length=1000)
    is_verified: bool | None = None
    is_active: bool | None = None
    sort_order: int | None = Field(default=None, ge=0)

    @field_validator("author_name", "trip_title", "comment", mode="before")
    @classmethod
    def strip_text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def reject_explicit_nulls(self) -> "AdminReviewUpdateRequest":
        for field in self.model_fields_set:
            if getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null.")
        return self


class AdminReviewResponse(CamelModel):
    id: uuid.UUID
    author_name: str
    trip_title: str
    rating: int
    comment: str
    is_verified: bool
    is_active: bool
    sort_order: int
    # CUSTOMER stories are "pending approval" until first published (approved_at set).
    source: Literal["ADMIN", "CUSTOMER"] = "ADMIN"
    approved_at: datetime | None = None
    contact_email: str | None = None
    created_at: datetime
    updated_at: datetime


class AdminCategoryCreateRequest(CamelModel):
    slug: str = Field(min_length=2, max_length=80, pattern=r"^[a-z0-9-]+$")
    label: str = Field(min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    display_order: int = Field(default=0, ge=0)
    is_active: bool = True


class AdminCategoryUpdateRequest(CamelModel):
    label: str | None = Field(default=None, min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    display_order: int | None = Field(default=None, ge=0)
    is_active: bool | None = None


class AdminCategoryResponse(CamelModel):
    id: uuid.UUID
    slug: str
    label: str
    description: str | None = None
    display_order: int
    is_active: bool
    created_at: datetime
    updated_at: datetime


GROUP_DISCOUNT_PAIR_MESSAGE = (
    "Set both groupDiscountMinSeats and groupDiscountPercent, or leave both empty."
)


def check_group_discount_pair(min_seats: int | None, percent: int | None) -> None:
    """Group discounts need both a seat threshold and a percentage."""
    if (min_seats is None) != (percent is None):
        raise ValueError(GROUP_DISCOUNT_PAIR_MESSAGE)


def _check_original_price(original: int | None, active: int, active_label: str) -> None:
    """Reject reference prices that would not represent a genuine discount."""
    if original is not None and original <= active:
        raise ValueError(f"originalPriceInr must be greater than {active_label}.")


ADVANCE_BELOW_PRICE_MESSAGE = "advanceAmountInr must be greater than 0 and less than priceInr."


def check_advance_below_price(advance: int | None, price: int | None) -> bool:
    """A per-seat deposit must be a genuine part-payment of the batch price."""
    return advance is None or (price is not None and 0 < advance < price)


TrailConditionValue = Literal["CLEAR", "SNOW_COVERED", "MONSOON_LUSH", "PERMIT_LIMITED"]


def check_weather_location_pair(latitude: float | None, longitude: float | None) -> None:
    if (latitude is None) != (longitude is None):
        raise ValueError("Set both latitude and longitude, or clear both.")


MAX_MALAYALAM_SUMMARY_LENGTH = 6000


def blank_to_none(value: object) -> object:
    """Trim free text; an empty value clears the field."""
    if isinstance(value, str):
        value = " ".join(value.split())
        return value or None
    return value


def clean_optional_line(value: object) -> object:
    """Collapse whitespace in optional one-line copy; blank becomes null."""
    if isinstance(value, str):
        cleaned = " ".join(value.split())
        return cleaned or None
    return value


class AdminTripCreateRequest(CamelModel):
    slug: str = Field(min_length=2, max_length=120, pattern=r"^[a-z0-9-]+$")
    title: str = Field(min_length=2, max_length=200)
    location_summary: str = Field(min_length=2, max_length=200)
    location_id: uuid.UUID | None = None
    duration_label: str = Field(min_length=1, max_length=60)
    difficulty: str = Field(default="Moderate", min_length=2, max_length=40)
    region: str | None = Field(default=None, max_length=80)
    _region = field_validator("region", mode="before")(blank_to_none)
    # Highest point of the trek in metres; printed on completion certificates.
    max_altitude_m: int | None = Field(default=None, ge=1, le=9000)
    short_description: str | None = Field(default=None, max_length=1000)
    description: str | None = None
    base_price_inr: int = Field(ge=0)
    # Optional genuine pre-discount reference price; must exceed the active price.
    original_price_inr: int | None = Field(default=None, gt=0)
    # Optional automatic group discount; both or neither.
    group_discount_min_seats: int | None = Field(default=None, ge=2, le=20)
    group_discount_percent: int | None = Field(default=None, ge=1, le=50)
    # Trip-wide default per-seat advance; must be below basePriceInr.
    advance_amount_inr: int | None = Field(default=None, gt=0)
    group_discount_label: str | None = Field(default=None, max_length=80)
    reporting_time_label: str | None = Field(default=None, max_length=200)
    malayalam_summary: str | None = Field(default=None, max_length=MAX_MALAYALAM_SUMMARY_LENGTH)
    _trip_lines = field_validator("group_discount_label", "reporting_time_label", mode="before")(
        clean_optional_line
    )
    _malayalam = field_validator("malayalam_summary", mode="before")(clean_cancellation_policy)
    cover_image_url: str = Field(min_length=1, max_length=500)
    cover_image_alt: str = Field(min_length=1, max_length=300)
    gallery_images: list[GalleryImageSchema] = Field(default_factory=list)
    itinerary: list[ItineraryDaySchema] = Field(default_factory=list)
    show_elevation_profile: bool = False
    requires_permit: bool = False
    # Base-camp coordinates for the live weather card; both or neither.
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    weather_location_id: uuid.UUID | None = None
    weather_location_label: str | None = Field(default=None, max_length=120)
    _weather_label = field_validator("weather_location_label", mode="before")(clean_optional_line)
    trail_condition: TrailConditionValue | None = None
    trail_status_note: str | None = Field(default=None, max_length=200)
    _trail_note = field_validator("trail_status_note", mode="before")(blank_to_none)
    # Up to 4 short tags (24 characters each); blanks and repeats are dropped.
    vibe_badges: list[VibeBadge] = Field(default_factory=list, max_length=MAX_VIBE_BADGES)
    inclusions: list[str] = Field(default_factory=list)
    exclusions: list[str] = Field(default_factory=list)
    diet_options: list[str] = Field(default_factory=list, max_length=MAX_TRIP_TAG_LIST)
    best_seasons: list[str] = Field(default_factory=list, max_length=MAX_TRIP_TAG_LIST)
    pickup_points: list[PickupPointSchema] = Field(default_factory=list)
    packing_list: list[PackingCategorySchema] = Field(default_factory=list, max_length=12)
    how_to_reach: HowToReachSchema | None = None
    cancellation_policy: str | None = Field(default=None, max_length=MAX_CANCELLATION_POLICY_LENGTH)
    # Optional price tiers; when any exist, bookings must pick one.
    packages: list[TripPackageInputSchema] = Field(
        default_factory=list, max_length=MAX_TRIP_PACKAGES
    )
    # Optional gear rate card for checkout add-ons.
    gear_items: list[GearItemInputSchema] = Field(default_factory=list, max_length=MAX_GEAR_ITEMS)
    category_ids: list[uuid.UUID] = Field(default_factory=list)
    # Brochure & PDF customizer.
    brochure_theme: BrochureThemeValue = DEFAULT_BROCHURE_THEME
    brochure_cover_layout: BrochureCoverLayoutValue = DEFAULT_BROCHURE_COVER_LAYOUT
    route_label: str | None = Field(default=None, max_length=200)
    brochure_tagline: str | None = Field(default=None, max_length=200)
    trip_highlights: list[TripHighlightSchema] = Field(
        default_factory=list, max_length=MAX_TRIP_HIGHLIGHTS
    )
    hotel_details: list[HotelDetailSchema] = Field(
        default_factory=list, max_length=MAX_HOTEL_DETAILS
    )
    brochure_sections: BrochureSectionsSchema | None = None
    _brochure_lines = field_validator("route_label", "brochure_tagline", mode="before")(
        clean_optional_line
    )
    is_featured: bool = False
    is_published: bool = True
    availability_status: TripAvailabilityStatus = "ACTIVE"
    reopens_label: str | None = Field(default=None, max_length=80)
    seasonal_notice: str | None = Field(default=None, max_length=500)
    publish_at: AwareDatetime | None = None
    unpublish_at: AwareDatetime | None = None
    seo_title: str | None = Field(default=None, max_length=70)
    seo_description: str | None = Field(default=None, max_length=170)
    seo_image_url: str | None = Field(default=None, max_length=500)
    seo_noindex: bool = False
    _clean_season = field_validator("reopens_label", "seasonal_notice", mode="before")(
        clean_optional_line
    )
    _clean_seo = field_validator("seo_title", "seo_description", mode="before")(
        clean_optional_line
    )

    @field_validator("seo_image_url")
    @classmethod
    def validate_seo_image(cls, value: str | None) -> str | None:
        return validate_link(value, allow_relative=True, field_label="SEO image URL") or None

    _clean_policy = field_validator("cancellation_policy", mode="before")(
        clean_cancellation_policy
    )
    _package_ids = field_validator("packages")(with_package_ids)
    _flat_packing = field_validator("packing_list", mode="before")(group_flat_packing_items)
    _gear_ids = field_validator("gear_items")(with_gear_ids)
    _vibe = field_validator("vibe_badges", mode="before")(clean_vibe_badges)

    @field_validator("diet_options", mode="before")
    @classmethod
    def clean_diet_options(cls, value: object) -> object:
        return clean_tag_list(value, max_items=MAX_TRIP_TAG_LIST, label="dietOptions")

    @field_validator("best_seasons", mode="before")
    @classmethod
    def clean_best_seasons(cls, value: object) -> object:
        return clean_tag_list(value, max_items=MAX_TRIP_TAG_LIST, label="bestSeasons")

    @model_validator(mode="after")
    def validate_original_price(self) -> "AdminTripCreateRequest":
        _check_original_price(self.original_price_inr, self.base_price_inr, "basePriceInr")
        if self.advance_amount_inr is not None and self.advance_amount_inr >= self.base_price_inr:
            raise ValueError("advanceAmountInr must be less than basePriceInr.")
        check_group_discount_pair(self.group_discount_min_seats, self.group_discount_percent)
        check_weather_location_pair(self.latitude, self.longitude)
        if (
            self.publish_at is not None
            and self.unpublish_at is not None
            and self.unpublish_at <= self.publish_at
        ):
            raise ValueError("unpublishAt must be after publishAt.")
        return self


class AdminTripUpdateRequest(CamelModel):
    slug: str | None = Field(default=None, min_length=2, max_length=120, pattern=r"^[a-z0-9-]+$")
    title: str | None = Field(default=None, min_length=2, max_length=200)
    location_summary: str | None = Field(default=None, min_length=2, max_length=200)
    # Send null to clear the linked library place.
    location_id: uuid.UUID | None = None
    duration_label: str | None = Field(default=None, min_length=1, max_length=60)
    difficulty: str | None = Field(default=None, min_length=2, max_length=40)
    region: str | None = Field(default=None, max_length=80)
    _region = field_validator("region", mode="before")(blank_to_none)
    # Send null to clear.
    max_altitude_m: int | None = Field(default=None, ge=1, le=9000)
    short_description: str | None = Field(default=None, max_length=1000)
    description: str | None = None
    base_price_inr: int | None = Field(default=None, ge=0)
    # Send null to clear the reference price.
    original_price_inr: int | None = Field(default=None, gt=0)
    # Send both as null to remove the group discount.
    group_discount_min_seats: int | None = Field(default=None, ge=2, le=20)
    group_discount_percent: int | None = Field(default=None, ge=1, le=50)
    # Send null to clear any of these four.
    advance_amount_inr: int | None = Field(default=None, gt=0)
    group_discount_label: str | None = Field(default=None, max_length=80)
    reporting_time_label: str | None = Field(default=None, max_length=200)
    malayalam_summary: str | None = Field(default=None, max_length=MAX_MALAYALAM_SUMMARY_LENGTH)
    _trip_lines = field_validator("group_discount_label", "reporting_time_label", mode="before")(
        clean_optional_line
    )
    _malayalam = field_validator("malayalam_summary", mode="before")(clean_cancellation_policy)
    cover_image_url: str | None = Field(default=None, min_length=1, max_length=500)
    cover_image_alt: str | None = Field(default=None, min_length=1, max_length=300)
    gallery_images: list[GalleryImageSchema] | None = None
    itinerary: list[ItineraryDaySchema] | None = None
    show_elevation_profile: bool | None = None
    requires_permit: bool | None = None
    # Send both as null to remove the weather location.
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    # Send null to clear the linked weather place or its display label.
    weather_location_id: uuid.UUID | None = None
    weather_location_label: str | None = Field(default=None, max_length=120)
    _weather_label = field_validator("weather_location_label", mode="before")(clean_optional_line)
    # Send null to clear.
    trail_condition: TrailConditionValue | None = None
    trail_status_note: str | None = Field(default=None, max_length=200)
    _trail_note = field_validator("trail_status_note", mode="before")(blank_to_none)
    # Replaces the list; null or [] clears it.
    vibe_badges: list[VibeBadge] | None = Field(default=None, max_length=MAX_VIBE_BADGES)
    inclusions: list[str] | None = None
    exclusions: list[str] | None = None
    diet_options: list[str] | None = Field(default=None, max_length=MAX_TRIP_TAG_LIST)
    best_seasons: list[str] | None = Field(default=None, max_length=MAX_TRIP_TAG_LIST)
    pickup_points: list[PickupPointSchema] | None = None
    packing_list: list[PackingCategorySchema] | None = Field(default=None, max_length=12)
    # Send null (or all-blank notes) to clear.
    how_to_reach: HowToReachSchema | None = None
    cancellation_policy: str | None = Field(default=None, max_length=MAX_CANCELLATION_POLICY_LENGTH)
    # Replaces the whole list; keep existing ids so past bookings still match. [] removes tiers.
    packages: list[TripPackageInputSchema] | None = Field(
        default=None, max_length=MAX_TRIP_PACKAGES
    )
    # Replaces the whole rate card; keep existing ids. null or [] removes it.
    gear_items: list[GearItemInputSchema] | None = Field(default=None, max_length=MAX_GEAR_ITEMS)
    category_ids: list[uuid.UUID] | None = None
    # Brochure & PDF customizer; null keeps theme/layout, clears the rest.
    brochure_theme: BrochureThemeValue | None = None
    brochure_cover_layout: BrochureCoverLayoutValue | None = None
    route_label: str | None = Field(default=None, max_length=200)
    brochure_tagline: str | None = Field(default=None, max_length=200)
    trip_highlights: list[TripHighlightSchema] | None = Field(
        default=None, max_length=MAX_TRIP_HIGHLIGHTS
    )
    hotel_details: list[HotelDetailSchema] | None = Field(
        default=None, max_length=MAX_HOTEL_DETAILS
    )
    # Send null to restore the default section map.
    brochure_sections: BrochureSectionsSchema | None = None
    _brochure_lines = field_validator("route_label", "brochure_tagline", mode="before")(
        clean_optional_line
    )
    is_featured: bool | None = None
    is_published: bool | None = None
    availability_status: TripAvailabilityStatus | None = None
    # Send null (or blank) to clear.
    reopens_label: str | None = Field(default=None, max_length=80)
    seasonal_notice: str | None = Field(default=None, max_length=500)
    publish_at: AwareDatetime | None = None
    unpublish_at: AwareDatetime | None = None
    seo_title: str | None = Field(default=None, max_length=70)
    seo_description: str | None = Field(default=None, max_length=170)
    seo_image_url: str | None = Field(default=None, max_length=500)
    seo_noindex: bool | None = None
    _clean_season = field_validator("reopens_label", "seasonal_notice", mode="before")(
        clean_optional_line
    )
    _clean_seo = field_validator("seo_title", "seo_description", mode="before")(
        clean_optional_line
    )

    @field_validator("seo_image_url")
    @classmethod
    def validate_seo_image(cls, value: str | None) -> str | None:
        return validate_link(value, allow_relative=True, field_label="SEO image URL") or None

    _clean_policy = field_validator("cancellation_policy", mode="before")(
        clean_cancellation_policy
    )
    _package_ids = field_validator("packages")(with_package_ids)
    _flat_packing = field_validator("packing_list", mode="before")(group_flat_packing_items)
    _gear_ids = field_validator("gear_items")(with_gear_ids)
    _vibe = field_validator("vibe_badges", mode="before")(clean_vibe_badges)

    @field_validator("diet_options", mode="before")
    @classmethod
    def clean_diet_options(cls, value: object) -> object:
        return clean_tag_list(value, max_items=MAX_TRIP_TAG_LIST, label="dietOptions")

    @field_validator("best_seasons", mode="before")
    @classmethod
    def clean_best_seasons(cls, value: object) -> object:
        return clean_tag_list(value, max_items=MAX_TRIP_TAG_LIST, label="bestSeasons")

    @model_validator(mode="after")
    def reject_null_required(self) -> "AdminTripUpdateRequest":
        if "slug" in self.model_fields_set and self.slug is None:
            raise ValueError("slug cannot be null.")
        if "seo_noindex" in self.model_fields_set and self.seo_noindex is None:
            raise ValueError("seoNoindex cannot be null.")
        if (
            self.publish_at is not None
            and self.unpublish_at is not None
            and self.unpublish_at <= self.publish_at
        ):
            raise ValueError("unpublishAt must be after publishAt.")
        return self


class AdminTripResponse(CamelModel):
    id: uuid.UUID
    slug: str
    title: str
    location_summary: str
    location_id: uuid.UUID | None = None
    duration_label: str
    difficulty: str
    region: str | None = None
    max_altitude_m: int | None = None
    show_elevation_profile: bool = False
    requires_permit: bool = False
    latitude: float | None = None
    longitude: float | None = None
    weather_location_id: uuid.UUID | None = None
    weather_location_label: str | None = None
    trail_condition: TrailConditionValue | None = None
    trail_status_note: str | None = None
    vibe_badges: list[str] = Field(default_factory=list)
    how_to_reach: HowToReachSchema | None = None
    cancellation_policy: str | None = None
    packages: list[TripPackageSchema] = Field(default_factory=list)
    gear_items: list[GearItemSchema] = Field(default_factory=list)
    short_description: str | None = None
    description: str | None = None
    base_price_inr: int
    original_price_inr: int | None = None
    group_discount_min_seats: int | None = None
    group_discount_percent: int | None = None
    advance_amount_inr: int | None = None
    group_discount_label: str | None = None
    reporting_time_label: str | None = None
    malayalam_summary: str | None = None
    cover_image_url: str
    cover_image_alt: str
    gallery_images: list[GalleryImageSchema] = Field(default_factory=list)
    # Content the editor needs for drafts and hidden trips, which have no public page.
    itinerary: list[ItineraryDaySchema] = Field(default_factory=list)
    inclusions: list[str] = Field(default_factory=list)
    exclusions: list[str] = Field(default_factory=list)
    diet_options: list[str] = Field(default_factory=list)
    best_seasons: list[str] = Field(default_factory=list)
    pickup_points: list[PickupPointSchema] = Field(default_factory=list)
    packing_list: list[PackingCategorySchema] = Field(default_factory=list)
    # Weather and elevation details a published trip must have but this one lacks.
    missing_trail_details: list[str] = Field(default_factory=list)
    category_ids: list[uuid.UUID]
    brochure_theme: BrochureThemeValue = DEFAULT_BROCHURE_THEME
    brochure_cover_layout: BrochureCoverLayoutValue = DEFAULT_BROCHURE_COVER_LAYOUT
    route_label: str | None = None
    brochure_tagline: str | None = None
    trip_highlights: list[TripHighlightSchema] = Field(default_factory=list)
    hotel_details: list[HotelDetailSchema] = Field(default_factory=list)
    brochure_sections: BrochureSectionsSchema = Field(default_factory=BrochureSectionsSchema)
    is_featured: bool
    is_published: bool
    availability_status: TripAvailabilityStatus = "ACTIVE"
    reopens_label: str | None = None
    seasonal_notice: str | None = None
    publish_at: datetime | None = None
    unpublish_at: datetime | None = None
    seo_title: str | None = None
    seo_description: str | None = None
    seo_image_url: str | None = None
    seo_noindex: bool = False
    created_at: datetime
    updated_at: datetime


class AdminBatchCreateRequest(CamelModel):
    trip_id: uuid.UUID
    batch_code: str = Field(min_length=2, max_length=60)
    start_date: date
    end_date: date
    price_inr: int = Field(ge=0)
    # Optional genuine pre-discount reference price; must exceed the active price.
    original_price_inr: int | None = Field(default=None, gt=0)
    # Optional per-seat advance deposit; must be below priceInr.
    advance_amount_inr: int | None = Field(default=None, gt=0)
    total_seats: int = Field(gt=0, le=500)
    blocked_seats: int = Field(default=0, ge=0, le=500)
    blocked_seats_note: str | None = Field(default=None, max_length=160)
    booking_closes_at: AwareDatetime | None = None
    status: Literal["OPEN", "FULL", "CLOSED", "CANCELLED"] = "OPEN"
    is_published: bool = True
    # Departure-only tags, e.g. "Full Moon Batch"; cards also show the trip's badges.
    vibe_badges: list[VibeBadge] = Field(default_factory=list, max_length=MAX_VIBE_BADGES)

    _vibe = field_validator("vibe_badges", mode="before")(clean_vibe_badges)
    _blocked_note = field_validator("blocked_seats_note", mode="before")(clean_optional_line)

    @model_validator(mode="after")
    def validate_dates(self) -> "AdminBatchCreateRequest":
        if self.end_date < self.start_date:
            raise ValueError("endDate must be on or after startDate.")
        _check_original_price(self.original_price_inr, self.price_inr, "priceInr")
        if not check_advance_below_price(self.advance_amount_inr, self.price_inr):
            raise ValueError(ADVANCE_BELOW_PRICE_MESSAGE)
        if self.blocked_seats > self.total_seats:
            raise ValueError(f"Only {self.total_seats} seats are free to block.")
        return self


class AdminBatchUpdateRequest(CamelModel):
    start_date: date | None = None
    end_date: date | None = None
    price_inr: int | None = Field(default=None, ge=0)
    # Send null to clear the reference price.
    original_price_inr: int | None = Field(default=None, gt=0)
    # Send null to stop offering a deposit.
    advance_amount_inr: int | None = Field(default=None, gt=0)
    total_seats: int | None = Field(default=None, gt=0, le=500)
    blocked_seats: int | None = Field(default=None, ge=0, le=500)
    blocked_seats_note: str | None = Field(default=None, max_length=160)
    # Send null to clear the online booking cutoff.
    booking_closes_at: AwareDatetime | None = None
    status: Literal["OPEN", "FULL", "CLOSED", "CANCELLED"] | None = None
    is_published: bool | None = None
    # Replaces the list; null or [] clears it.
    vibe_badges: list[VibeBadge] | None = Field(default=None, max_length=MAX_VIBE_BADGES)

    _vibe = field_validator("vibe_badges", mode="before")(clean_vibe_badges)
    _blocked_note = field_validator("blocked_seats_note", mode="before")(clean_optional_line)

    @model_validator(mode="after")
    def reject_null_not_null(self) -> "AdminBatchUpdateRequest":
        if "blocked_seats" in self.model_fields_set and self.blocked_seats is None:
            raise ValueError("blockedSeats cannot be null.")
        if "total_seats" in self.model_fields_set and self.total_seats is None:
            raise ValueError("totalSeats cannot be null.")
        if "price_inr" in self.model_fields_set and self.price_inr is None:
            raise ValueError("priceInr cannot be null.")
        if "start_date" in self.model_fields_set and self.start_date is None:
            raise ValueError("startDate cannot be null.")
        if "end_date" in self.model_fields_set and self.end_date is None:
            raise ValueError("endDate cannot be null.")
        if "status" in self.model_fields_set and self.status is None:
            raise ValueError("status cannot be null.")
        if "is_published" in self.model_fields_set and self.is_published is None:
            raise ValueError("isPublished cannot be null.")
        return self


class AdminBatchResponse(CamelModel):
    id: uuid.UUID
    trip_id: uuid.UUID
    batch_code: str
    start_date: date
    end_date: date
    price_inr: int
    original_price_inr: int | None = None
    advance_amount_inr: int | None = None
    total_seats: int
    booked_seats: int
    reserved_seats: int
    blocked_seats: int = 0
    blocked_seats_note: str | None = None
    booking_closes_at: datetime | None = None
    booking_closed: bool = False
    seats_left: int
    status: str
    is_published: bool
    vibe_badges: list[str] = Field(default_factory=list)
    coordinator_admin_id: uuid.UUID | None = None
    created_at: datetime
    updated_at: datetime


class AdminBatchCoordinatorRequest(CamelModel):
    """Assign (or clear with null) the trek leader / operations manager running a batch."""

    coordinator_admin_id: uuid.UUID | None = None


class AdminCoordinatorOption(CamelModel):
    id: uuid.UUID
    full_name: str
    role: str


class AdminBatchCoordinatorResponse(CamelModel):
    batch: AdminBatchResponse
    # Overlapping departures or time off for the coordinator; assignment still saved.
    warnings: list[str] = Field(default_factory=list)
    warning_items: list[CoordinatorWarning] = Field(default_factory=list)


class AdminTravelerSummary(CamelModel):
    id: uuid.UUID
    full_name: str
    age: int | None = None
    dob: date | None = None
    gender: str | None = None
    phone: str | None = None
    id_proof_type: str | None = None
    id_proof_number: str | None = None
    forest_permit_taken: bool = False
    checked_in_at: datetime | None = None
    no_show_at: datetime | None = None
    id_photo_uploaded: bool = False


class AdminGearPaymentSummary(CamelModel):
    """A captured gear (ADDONS) payment on a booking, so admins can refund it."""

    id: uuid.UUID
    amount_paise: int
    status: str
    refunded_paise: int = 0
    created_at: datetime


class AdminBookingSearchRequest(CamelModel):
    """Booking filters sent in the body, so typed names and phones stay out of access logs."""

    trip_id: uuid.UUID | None = None
    batch_id: uuid.UUID | None = None
    status: str | None = Field(default=None, max_length=30)
    source: str | None = Field(default=None, max_length=20)
    search: str | None = Field(default=None, max_length=120)


class AdminBookingSummaryResponse(CamelModel):
    id: uuid.UUID
    public_reference: str
    roster_revision: int = 0
    organization_id: uuid.UUID | None = None
    coordinator_name: str | None = None
    coordinator_phone: str | None = None
    coordinator_email: str | None = None
    batch_id: uuid.UUID
    status: str
    seat_count: int
    complimentary_seats: int = 0
    subtotal_inr: int
    group_discount_inr: int = 0
    promo_code: str | None = None
    promo_discount_inr: int = 0
    manual_discount_inr: int = 0
    manual_discount_reason: str | None = None
    total_amount_inr: int
    amount_paid_inr: int = 0
    payment_option: str = "FULL"
    upfront_amount_inr: int
    balance_due_inr: int = 0
    balance_paid_at: datetime | None = None
    booking_source: str = "WEBSITE"
    lead_referral_source: str | None = None
    referred_by_admin_id: uuid.UUID | None = None
    forest_permit_taken: bool = False
    offline_payment_note: str | None = None
    recorded_by_admin_id: uuid.UUID | None = None
    enquiry_lead_id: uuid.UUID | None = None
    quotation_id: uuid.UUID | None = None
    quotation_reference: str | None = None
    checked_in_at: datetime | None = None
    pass_access_token: str | None = None
    lead_name: str
    lead_email: str
    lead_phone: str
    pickup_point: str | None = None
    package_id: str | None = None
    package_name: str | None = None
    package_pickup_location: str | None = None
    gear_addons: list[GearAddonSchema] = Field(default_factory=list)
    addons_total_inr: int = 0
    cancellation_charges_inr: int = 0
    gear_payments: list[AdminGearPaymentSummary] = Field(default_factory=list)
    latest_offline_payment_id: uuid.UUID | None = None
    latest_offline_payment_has_proof: bool = False
    travelers: list[AdminTravelerSummary] = Field(default_factory=list)
    reserved_until: datetime | None = None
    confirmed_at: datetime | None = None
    created_at: datetime


class AdminBookingStatusUpdateRequest(CamelModel):
    # COMPLETED is allowed once the batch has ended and issues completion certificates.
    status: Literal["CONFIRMED", "CANCELLED", "COMPLETED"]
    reason: str = Field(min_length=3, max_length=255)


class AdminBalancePaymentRequest(CamelModel):
    """Record collection of an advance booking's outstanding balance outside Razorpay."""

    method: Literal["CASH", "UPI", "BANK_TRANSFER"]
    # Must equal the balance due: partial collections are not tracked.
    amount_inr: int = Field(gt=0)
    reference: str | None = Field(default=None, max_length=120)
    note: str | None = Field(default=None, max_length=255)

    @field_validator("reference", "note")
    @classmethod
    def blank_is_none(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip() or None


class AdminOfflineBookingCreateRequest(CamelModel):
    """Concurrency-safe admin manual booking (WhatsApp / Phone / Walk-in / Instagram)."""

    batch_id: uuid.UUID
    booking_source: Literal["WHATSAPP", "PHONE", "WALK_IN", "INSTAGRAM"] = "WHATSAPP"
    lead_referral_source: str | None = Field(default=None, max_length=80)
    seat_count: int = Field(ge=1, le=500)
    complimentary_seats: int = Field(default=0, ge=0, le=499)
    lead_name: str = Field(min_length=2, max_length=150)
    # Optional so a WhatsApp booking can be logged in seconds; stored as "" when omitted.
    lead_email: str = Field(default="", max_length=255)
    lead_phone: str = Field(min_length=7, max_length=32)
    pickup_point: str | None = Field(default=None, max_length=150)
    package_id: str | None = Field(default=None, max_length=40)
    gear: list[GearSelectionSchema] = Field(default_factory=list, max_length=MAX_GEAR_ITEMS * 2)
    _unique_gear = field_validator("gear")(check_unique_gear_lines)
    # Partial rosters are fine; the customer completes the rest via the share link.
    travelers: list[TravelerCreateSchema] = Field(default_factory=list, max_length=500)
    manual_discount_inr: int = Field(default=0, ge=0, le=500000)
    manual_discount_reason: str | None = Field(default=None, max_length=200)
    redeem_points: int = Field(default=0, ge=0, le=1_000_000)
    amount_paid_inr: int = Field(default=0, ge=0)
    payment_method: Literal["UPI_DIRECT", "BANK_TRANSFER", "CASH"] = "UPI_DIRECT"
    offline_payment_note: str | None = Field(default=None, max_length=300)
    allow_overbook: bool = False
    notes: str | None = Field(default=None, max_length=500)
    enquiry_lead_id: uuid.UUID | None = None
    quotation_id: uuid.UUID | None = None
    seat_hold_id: uuid.UUID | None = None
    organization_id: uuid.UUID | None = None
    coordinator_name: str | None = Field(default=None, min_length=2, max_length=150)
    coordinator_phone: str | None = Field(default=None, max_length=32)
    coordinator_email: str | None = Field(default=None, max_length=255)

    @field_validator("coordinator_name", "coordinator_phone", "coordinator_email", mode="before")
    @classmethod
    def blank_coordinator_is_none(cls, value: object) -> object:
        if isinstance(value, str):
            return " ".join(value.split()) or None
        return value

    @field_validator("coordinator_email")
    @classmethod
    def check_coordinator_email(cls, value: str | None) -> str | None:
        if value is None:
            return None
        local, sep, domain = value.lower().partition("@")
        if not sep or not local or "." not in domain:
            raise ValueError("Enter a valid coordinator email address.")
        return value.lower()

    @field_validator("lead_email")
    @classmethod
    def normalize_lead_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        if not normalized:
            return ""
        local, sep, domain = normalized.partition("@")
        if not sep or not local or "." not in domain:
            raise ValueError("Enter a valid email address.")
        return normalized

    @field_validator("lead_name", "lead_phone")
    @classmethod
    def strip_required(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank.")
        return cleaned

    @field_validator(
        "manual_discount_reason",
        "offline_payment_note",
        "pickup_point",
        "notes",
        "lead_referral_source",
    )
    @classmethod
    def blank_text_is_none(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip() or None

    @model_validator(mode="after")
    def validate_travelers(self) -> "AdminOfflineBookingCreateRequest":
        if len(self.travelers) > self.seat_count:
            raise ValueError("Traveler rows cannot exceed seatCount.")
        if self.complimentary_seats >= self.seat_count:
            raise ValueError("complimentarySeats must be less than seatCount.")
        return self


class AdminRecordPaymentRequest(CamelModel):
    """Record partial or full offline payment toward a booking's pending balance."""

    method: Literal["CASH", "UPI_DIRECT", "BANK_TRANSFER", "UPI"]
    amount_inr: int = Field(gt=0)
    reference: str | None = Field(default=None, max_length=120)
    note: str | None = Field(default=None, max_length=300)

    @field_validator("reference", "note")
    @classmethod
    def blank_is_none(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip() or None


class AdminCheckInUpdateRequest(CamelModel):
    checked_in: bool
    traveler_id: uuid.UUID | None = None
    occurred_at: datetime | None = None


class AdminForestPermitUpdateRequest(CamelModel):
    """Toggle forest permit status on a booking or an individual traveler."""

    forest_permit_taken: bool
    traveler_id: uuid.UUID | None = None


class AdminTravelerRosterItem(CamelModel):
    id: uuid.UUID | None = None
    full_name: str = Field(min_length=2, max_length=150)
    phone: str | None = Field(default=None, max_length=32)
    age: int | None = Field(default=None, ge=1, le=120)
    dob: date | None = None
    id_proof_type: Literal["Aadhaar", "PAN", "Driving License"] | None = None
    id_proof_number: str | None = Field(default=None, max_length=64)
    forest_permit_taken: bool = False

    @field_validator("full_name", mode="before")
    @classmethod
    def collapse_name(cls, value: object) -> object:
        return " ".join(value.split()) if isinstance(value, str) else value

    @field_validator("phone", "id_proof_number", mode="before")
    @classmethod
    def blank_str_is_none(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value


class AdminBookingRosterUpdateRequest(CamelModel):
    """Update lead referral source, forest permit status, and full co-traveler roster."""

    lead_referral_source: str | None = Field(default=None, max_length=80)
    forest_permit_taken: bool | None = None
    travelers: list[AdminTravelerRosterItem] = Field(default_factory=list, max_length=500)
    expected_roster_revision: int | None = Field(default=None, ge=0)

    @field_validator("lead_referral_source", mode="before")
    @classmethod
    def blank_referral_is_none(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value


class AdminFinanceEntryBase(CamelModel):
    """Shared validation for itemized ledger lines; amounts are rupees with up to 2 decimals."""

    amount_inr: Decimal = Field(gt=0, le=Decimal("10000000"), max_digits=10, decimal_places=2)
    entry_date: date | None = None
    note: str | None = Field(default=None, max_length=300)

    @field_validator("note", mode="before")
    @classmethod
    def blank_note_is_none(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value


class AdminFinanceEntryCreateRequest(AdminFinanceEntryBase):
    """Log one expense, ancillary margin, or monthly overhead line."""

    kind: Literal["EXPENSE", "MARGIN", "OVERHEAD"]
    category: str = Field(min_length=2, max_length=32)
    batch_id: uuid.UUID | None = None
    receipt_object_key: str | None = Field(default=None, max_length=300)
    paid_by_admin_id: uuid.UUID | None = None


class AdminFinanceEntryUpdateRequest(CamelModel):
    """Edit an existing ledger line; kind and batch are fixed once logged."""

    category: str | None = Field(default=None, min_length=2, max_length=32)
    amount_inr: Decimal | None = Field(
        default=None, gt=0, le=Decimal("10000000"), max_digits=10, decimal_places=2
    )
    entry_date: date | None = None
    note: str | None = Field(default=None, max_length=300)
    receipt_object_key: str | None = Field(default=None, max_length=300)
    paid_by_admin_id: uuid.UUID | None = None

    @field_validator("note", mode="before")
    @classmethod
    def blank_note_is_none(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value


class AdminFinanceEntryResponse(CamelModel):
    id: uuid.UUID
    kind: str
    category: str
    batch_id: uuid.UUID | None = None
    amount_paise: int
    entry_date: date
    note: str | None = None
    has_receipt: bool = False
    approval_status: str = "APPROVED"
    decided_by_admin_id: uuid.UUID | None = None
    decided_at: datetime | None = None
    decision_note: str | None = None
    paid_by_admin_id: uuid.UUID | None = None
    paid_by_name: str | None = None
    reimbursed_at: datetime | None = None
    reimbursed_by_admin_id: uuid.UUID | None = None
    reimbursement_method: str | None = None
    reimbursement_reference: str | None = None
    # Filled in the approvals queue only.
    batch_code: str | None = None
    trip_title: str | None = None
    created_by_name: str | None = None
    created_by_admin_id: uuid.UUID | None = None
    updated_by_admin_id: uuid.UUID | None = None
    created_at: datetime
    updated_at: datetime


class AdminBatchRepeatRequest(CamelModel):
    """Clone a batch onto multiple unique future start dates with sequential codes."""

    source_batch_id: uuid.UUID
    start_dates: list[date] = Field(min_length=1, max_length=26)
    code_prefix: str = Field(min_length=2, max_length=40)

    @field_validator("code_prefix", mode="before")
    @classmethod
    def clean_prefix(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @model_validator(mode="after")
    def validate_unique_dates(self) -> "AdminBatchRepeatRequest":
        if len(set(self.start_dates)) != len(self.start_dates):
            raise ValueError("startDates must be unique.")
        return self


class AdminBatchPnlRow(CamelModel):
    """Batch P&L in paise: (collected - refunded) + margins - expenses."""

    batch_id: uuid.UUID
    trip_id: uuid.UUID
    trip_title: str
    batch_code: str
    start_date: date
    end_date: date
    status: str
    booked_seats: int
    total_seats: int
    collected_paise: int
    refunded_paise: int
    tax_collected_paise: int = 0
    margin_paise: int
    expense_paise: int
    pending_expenses_paise: int = 0
    expense_by_category_paise: dict[str, int] = Field(default_factory=dict)
    # Payments that followed moved seats: part of the profit, and zero across all departures.
    moved_paise: int = 0
    # Shown only: credit used here was paid for on another trek, credit given is still owed.
    credit_used_paise: int = 0
    credit_given_paise: int = 0
    net_profit_paise: int


class AdminBatchFinanceResponse(CamelModel):
    pnl: AdminBatchPnlRow
    entries: list[AdminFinanceEntryResponse]


class AdminMonthlyPnlSummary(CamelModel):
    """Monthly P&L in paise, bucketed by IST calendar month of each transaction."""

    month: str
    collected_paise: int
    refunded_paise: int
    tax_collected_paise: int = 0
    margin_paise: int
    expense_paise: int
    overhead_paise: int
    overhead_by_category_paise: dict[str, int] = Field(default_factory=dict)
    net_profit_paise: int
    has_activity: bool


class AdminFinancePnlResponse(CamelModel):
    month: str
    summary: AdminMonthlyPnlSummary
    previous: AdminMonthlyPnlSummary
    batches: list[AdminBatchPnlRow]
    overheads: list[AdminFinanceEntryResponse]


class AuditLogResponse(CamelModel):
    id: uuid.UUID
    actor_admin_id: uuid.UUID | None = None
    # Display name and role slug of the acting admin; None for system or deleted actors.
    actor_name: str | None = None
    actor_role: str | None = None
    action: str
    resource_type: str
    resource_id: str | None = None
    details: dict[str, Any]
    created_at: datetime

