from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Float,
    Integer,
    String,
    Text,
    false,
    text,
    true,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin
from app.models.trip import BrochureTheme

DEFAULT_SECTIONS_CONFIG: list[dict[str, Any]] = [
    {"key": "hero", "visible": True, "order": 1},
    {"key": "upcoming_batches", "visible": True, "order": 2},
    {"key": "social_gallery", "visible": True, "order": 3},
    {"key": "reviews", "visible": True, "order": 4},
    {"key": "beginner_guide", "visible": True, "order": 5},
    {"key": "faqs", "visible": True, "order": 6},
]


def with_default_sections(config: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    """Append default sections missing from a stored layout (e.g. saved before they existed).

    Unknown keys are dropped so a stale layout never fails response validation.
    """
    known = {item["key"] for item in DEFAULT_SECTIONS_CONFIG}
    stored = [dict(item) for item in (config or []) if item.get("key") in known]
    present = {item["key"] for item in stored}
    next_order = max((int(item.get("order", 0)) for item in stored), default=0)
    for default in DEFAULT_SECTIONS_CONFIG:
        if default["key"] not in present:
            next_order += 1
            stored.append({**default, "order": next_order})
    return stored


DEFAULT_LEAD_POPUP_BADGE = "Trek Concierge"
DEFAULT_LEAD_POPUP_TITLE = "Plan your next trek with a specialist"
DEFAULT_LEAD_POPUP_SUBTITLE = (
    "Share your name and WhatsApp number and our team will send dates, prices and the brochure."
)
DEFAULT_LEAD_POPUP_CTA = "Get trek details"


class SiteSettings(TimestampMixin, Base):
    """CMS-managed global site settings, hero, announcement bar, and landing layout."""

    __tablename__ = "site_settings"
    __table_args__ = (
        CheckConstraint("referral_discount_inr >= 0", name="non_negative_referral_discount"),
        CheckConstraint(
            "animation_preset IN ('NONE', 'SUBTLE', 'CINEMATIC')", name="valid_animation_preset"
        ),
        CheckConstraint(
            "hero_autoplay_ms = 0 OR hero_autoplay_ms BETWEEN 2000 AND 20000",
            name="valid_hero_autoplay_ms",
        ),
        CheckConstraint("stories_layout IN ('CAROUSEL', 'GRID')", name="valid_stories_layout"),
        CheckConstraint("gallery_layout IN ('CAROUSEL', 'GRID')", name="valid_gallery_layout"),
        CheckConstraint(
            "lead_popup_delay_seconds BETWEEN 0 AND 120", name="valid_lead_popup_delay_seconds"
        ),
        CheckConstraint(
            "brochure_watermark_opacity BETWEEN 0 AND 0.3",
            name="valid_brochure_watermark_opacity",
        ),
        CheckConstraint(
            "featured_brochure_template IN ("
            + ", ".join(f"'{theme.value}'" for theme in BrochureTheme)
            + ")",
            name="valid_featured_brochure_template",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    site_title: Mapped[str] = mapped_column(String(120), nullable=False)
    tagline: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    logo_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    footer_summary: Mapped[str] = mapped_column(Text, nullable=False, default="")
    whatsapp_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    contact_email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    contact_phone: Mapped[str | None] = mapped_column(String(40), nullable=True)
    social_links: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)

    announcement_message: Mapped[str | None] = mapped_column(String(300), nullable=True)
    announcement_cta_label: Mapped[str | None] = mapped_column(String(80), nullable=True)
    announcement_cta_href: Mapped[str | None] = mapped_column(String(300), nullable=True)
    announcement_visible: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    hero_headline: Mapped[str | None] = mapped_column(String(240), nullable=True)
    hero_subheadline: Mapped[str | None] = mapped_column(Text, nullable=True)
    hero_image_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    hero_image_alt: Mapped[str | None] = mapped_column(String(300), nullable=True)
    hero_cta_label: Mapped[str | None] = mapped_column(String(80), nullable=True)
    hero_cta_href: Mapped[str | None] = mapped_column(String(300), nullable=True)

    sections_config: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON,
        nullable=False,
        default=lambda: [dict(item) for item in DEFAULT_SECTIONS_CONFIG],
    )
    social_gallery: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # Short trust/USP labels shown on landing and trek detail pages, in display order.
    trust_badges: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    # "New to trekking?" guide: {"heading", "subtitle", "steps": [{"title", "description"}]}.
    beginner_guide: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # Header menu: {"links": [{"key", "label", "show_on_desktop", "show_on_mobile"}],
    # "desktop_cta": {"enabled", "label"}, "whatsapp_cta": {"enabled", "label"}}.
    navigation: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # Homepage Upcoming Batches controls (filters, freshness badge, date pills, card buttons).
    batch_discovery: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # Destinations-page trek comparison: toggle, button labels and table rows.
    trek_comparison: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # Gear add-ons paid for after booking: toggle and the booking-pass panel text.
    post_booking_addons: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # Trek-page readiness quiz: questions, answer weights and per-difficulty results.
    readiness_check: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # Trek-page weather card: toggle, labels and the public text for each trail condition.
    live_weather: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # Trek-page "Split Cost with Friends" drawer: toggle and labels.
    cost_splitter: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # Booking-pass countdown, readiness progress, calendar links and emergency contacts.
    departure_hub: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # Trek-page visual altitude benchmark scale ("See where this trek sits").
    altitude_scale: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # "Bring Your Squad" auto-referral codes on confirmed bookings.
    enable_squad_referrals: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )
    referral_discount_inr: Mapped[int] = mapped_column(
        Integer, nullable=False, default=250, server_default="250"
    )
    # CMS-editable WhatsApp quick templates for Admin Bookings follow-ups.
    whatsapp_templates: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # Site-wide motion level for reveals, hover effects and the hero slider.
    animation_preset: Mapped[str] = mapped_column(
        String(12), nullable=False, default="CINEMATIC", server_default="CINEMATIC"
    )
    # Homepage hero slider: [{"id", "image_url", "image_alt", "badge_text", "headline",
    # "subheadline", "primary_cta_label", "primary_cta_href", "secondary_cta_label",
    # "secondary_cta_href"}]. Empty falls back to the single hero fields above.
    hero_slides: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON, nullable=False, default=list, server_default="[]"
    )
    # Milliseconds per hero slide; 0 turns autoplay off.
    hero_autoplay_ms: Mapped[int] = mapped_column(
        Integer, nullable=False, default=5000, server_default="5000"
    )
    # Traveller stories (reviews) and social gallery: swipeable carousel or grid.
    stories_layout: Mapped[str] = mapped_column(
        String(10), nullable=False, default="CAROUSEL", server_default="CAROUSEL"
    )
    gallery_layout: Mapped[str] = mapped_column(
        String(10), nullable=False, default="CAROUSEL", server_default="CAROUSEL"
    )
    # Lead concierge popup (public copy) and lead integrations (admin-only).
    lead_popup_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )
    # Temporary kill-switch for new online bookings (managed separately from CMS settings).
    online_booking_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )
    online_booking_paused_message: Mapped[str | None] = mapped_column(String(300), nullable=True)
    # Temporary pauses, kept apart from each feature's own settings so resuming restores them.
    online_payments_paused: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    promo_codes_paused: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    squad_referrals_paused: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    group_discounts_paused: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    loyalty_paused: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    travel_credit_paused: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    # Departure readiness checklist and alert thresholds (managed separately from CMS settings).
    operations_config: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # Alert thresholds and suggestions (super admin only; see InsightsConfig).
    insights_config: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # Loyalty programme settings (super admin only; off by default).
    loyalty_config: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # Travel credit (super admin only; off until the owner sets how long credit lasts).
    travel_credit_config: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # Invoicing and optional GST settings (super admin only; GST off by default).
    invoicing_config: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    lead_popup_delay_seconds: Mapped[int] = mapped_column(
        Integer, nullable=False, default=6, server_default="6"
    )
    lead_popup_badge: Mapped[str] = mapped_column(
        String(40),
        nullable=False,
        default=DEFAULT_LEAD_POPUP_BADGE,
        server_default=DEFAULT_LEAD_POPUP_BADGE,
    )
    lead_popup_title: Mapped[str] = mapped_column(
        String(120),
        nullable=False,
        default=DEFAULT_LEAD_POPUP_TITLE,
        server_default=DEFAULT_LEAD_POPUP_TITLE,
    )
    lead_popup_subtitle: Mapped[str] = mapped_column(
        String(300),
        nullable=False,
        default=DEFAULT_LEAD_POPUP_SUBTITLE,
        server_default=DEFAULT_LEAD_POPUP_SUBTITLE,
    )
    lead_popup_cta_label: Mapped[str] = mapped_column(
        String(40),
        nullable=False,
        default=DEFAULT_LEAD_POPUP_CTA,
        server_default=DEFAULT_LEAD_POPUP_CTA,
    )
    # /enquire page copy; null keeps the defaults (see EnquiryPageSchema).
    enquiry_page: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # Stories / trek Q&A headings and the "all trips" pill; null keeps the defaults.
    section_copy: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # Shared secret ManyChat / Meta DM bots send in X-Webhook-Secret; never returned by the API.
    social_webhook_secret: Mapped[str | None] = mapped_column(String(128), nullable=True)
    enable_google_sheets_sync: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    google_sheets_webhook_url: Mapped[str | None] = mapped_column(String(500), nullable=True)

    # Brochure branding shared by every trip PDF.
    brochure_terms_and_conditions: Mapped[list[Any]] = mapped_column(
        JSON, nullable=False, default=list
    )
    # {"intro": str, "items": [str, ...]}; null prints no policy unless the trip has its own.
    brochure_cancellation_policy: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    brochure_phones: Mapped[list[Any]] = mapped_column(JSON, nullable=False, default=list)
    brochure_email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    brochure_website: Mapped[str | None] = mapped_column(String(255), nullable=True)
    brochure_watermark_opacity: Mapped[float] = mapped_column(
        Float, nullable=False, default=0.06, server_default=text("0.06")
    )
    # Headings and closing lines for the Signature brochure; null uses the defaults.
    brochure_copy: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # Headings, safety notes and emergency numbers of the travel handbook.
    handbook_copy: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # The brochure template recommended to customers and admins ("Top Pick" ribbon).
    featured_brochure_template: Mapped[str] = mapped_column(
        String(30),
        nullable=False,
        default=BrochureTheme.EMERALD_EXPEDITION.value,
        server_default=BrochureTheme.EMERALD_EXPEDITION.value,
    )
    featured_brochure_badge_label: Mapped[str] = mapped_column(
        String(40), nullable=False, default="Top Pick", server_default="Top Pick"
    )
    brochure_section_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )
    # Ordered BrochureTheme values offered to customers; null keeps today's default set.
    brochure_picker_templates: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    # Trip page "Trip Brochure" section copy overrides; null or blank fields use defaults.
    brochure_section_copy: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # Trip page "Trip Brochure" presentation layout; null uses defaults.
    brochure_presentation: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
