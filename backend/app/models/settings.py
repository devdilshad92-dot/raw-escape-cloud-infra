from typing import Any

from sqlalchemy import JSON, Boolean, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin

DEFAULT_SECTIONS_CONFIG: list[dict[str, Any]] = [
    {"key": "hero", "visible": True, "order": 1},
    {"key": "upcoming_batches", "visible": True, "order": 2},
    {"key": "social_gallery", "visible": True, "order": 3},
]


class SiteSettings(TimestampMixin, Base):
    """CMS-managed global site settings, hero, announcement bar, and landing layout."""

    __tablename__ = "site_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    site_title: Mapped[str] = mapped_column(String(120), nullable=False)
    tagline: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    logo_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    footer_summary: Mapped[str] = mapped_column(Text, nullable=False, default="")
    whatsapp_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    contact_email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    contact_phone: Mapped[str | None] = mapped_column(String(40), nullable=True)
    social_links: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON, nullable=False, default=list
    )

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

