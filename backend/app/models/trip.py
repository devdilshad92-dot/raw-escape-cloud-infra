import uuid
from datetime import UTC, datetime
from enum import StrEnum
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Table,
    Text,
    Uuid,
    false,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.batch import Batch
    from app.models.category import Category

trip_categories = Table(
    "trip_categories",
    Base.metadata,
    Column(
        "trip_id",
        Uuid(as_uuid=True),
        ForeignKey("trips.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "category_id",
        Uuid(as_uuid=True),
        ForeignKey("categories.id", ondelete="CASCADE"),
        primary_key=True,
    ),
)


class TrailCondition(StrEnum):
    """Admin-set trail status badge; the public label for each comes from site settings."""

    CLEAR = "CLEAR"
    SNOW_COVERED = "SNOW_COVERED"
    MONSOON_LUSH = "MONSOON_LUSH"
    PERMIT_LIMITED = "PERMIT_LIMITED"


class TripAvailability(StrEnum):
    """Seasonal visibility, separate from `is_published` (the draft switch).

    ACTIVE: listed and bookable. SEASONALLY_CLOSED: listed and browsable (itinerary, SEO) but
    new bookings are refused. HIDDEN: off every public list and page; existing bookings,
    passes and certificates keep working.
    """

    ACTIVE = "ACTIVE"
    SEASONALLY_CLOSED = "SEASONALLY_CLOSED"
    HIDDEN = "HIDDEN"


class BrochureTheme(StrEnum):
    """Visual theme of the trip's magazine brochure PDF."""

    EMERALD_EXPEDITION = "EMERALD_EXPEDITION"
    DESERT_ROYAL = "DESERT_ROYAL"
    ALPINE_SNOW = "ALPINE_SNOW"
    EDITORIAL_HERITAGE = "EDITORIAL_HERITAGE"
    ALPINE_MINIMAL = "ALPINE_MINIMAL"
    MIDNIGHT_EXPEDITION = "MIDNIGHT_EXPEDITION"
    COASTAL_MONSOON = "COASTAL_MONSOON"
    HIMALAYAN_SUNRISE = "HIMALAYAN_SUNRISE"
    MISTY_HIGHLANDS = "MISTY_HIGHLANDS"
    NOMAD_JOURNAL = "NOMAD_JOURNAL"
    SIGNATURE_EDITORIAL = "SIGNATURE_EDITORIAL"


class BrochureCoverLayout(StrEnum):
    """FULL_BLEED: one edge-to-edge cover photo. EDITORIAL_COLLAGE: a three-photo collage."""

    FULL_BLEED = "FULL_BLEED"
    EDITORIAL_COLLAGE = "EDITORIAL_COLLAGE"


class Trip(TimestampMixin, Base):
    """CMS-managed trek or expedition catalog entry."""

    __tablename__ = "trips"
    __table_args__ = (
        CheckConstraint("base_price_inr >= 0", name="non_negative_base_price"),
        CheckConstraint(
            "original_price_inr IS NULL OR original_price_inr > base_price_inr",
            name="original_price_above_base_price",
        ),
        CheckConstraint(
            "(group_discount_min_seats IS NULL AND group_discount_percent IS NULL)"
            " OR (group_discount_min_seats BETWEEN 2 AND 20"
            " AND group_discount_percent BETWEEN 1 AND 50)",
            name="group_discount_valid",
        ),
        CheckConstraint(
            "advance_amount_inr IS NULL OR advance_amount_inr > 0",
            name="positive_trip_advance",
        ),
        CheckConstraint(
            "max_altitude_m IS NULL OR max_altitude_m BETWEEN 1 AND 9000",
            name="max_altitude_range",
        ),
        CheckConstraint(
            "(latitude IS NULL AND longitude IS NULL)"
            " OR (latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180)",
            name="weather_location_pair",
        ),
        CheckConstraint(
            "trail_condition IS NULL OR trail_condition IN"
            " ('CLEAR', 'SNOW_COVERED', 'MONSOON_LUSH', 'PERMIT_LIMITED')",
            name="valid_trail_condition",
        ),
        CheckConstraint(
            "availability_status IN ('ACTIVE', 'SEASONALLY_CLOSED', 'HIDDEN')",
            name="valid_availability_status",
        ),
        CheckConstraint(
            "brochure_theme IN ("
            + ", ".join(f"'{theme.value}'" for theme in BrochureTheme)
            + ")",
            name="valid_brochure_theme",
        ),
        CheckConstraint(
            "brochure_cover_layout IN ('FULL_BLEED', 'EDITORIAL_COLLAGE')",
            name="valid_brochure_cover_layout",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    slug: Mapped[str] = mapped_column(String(120), unique=True, index=True, nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    location_summary: Mapped[str] = mapped_column(String(200), nullable=False)
    location_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("locations.id", ondelete="RESTRICT"),
        index=True,
        nullable=True,
    )
    duration_label: Mapped[str] = mapped_column(String(60), nullable=False)
    difficulty: Mapped[str] = mapped_column(String(40), nullable=False, default="Moderate")
    # Broad area used by the homepage region filter, e.g. "Western Ghats" or "Himalayas".
    region: Mapped[str | None] = mapped_column(String(80), nullable=True)
    short_description: Mapped[str | None] = mapped_column(Text, nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    base_price_inr: Mapped[int] = mapped_column(Integer, nullable=False)
    # Optional genuine pre-discount reference price, shown struck through publicly.
    original_price_inr: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Optional automatic discount when one booking has at least `group_discount_min_seats`.
    group_discount_min_seats: Mapped[int | None] = mapped_column(Integer, nullable=True)
    group_discount_percent: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Default per-seat advance deposit for every batch and package that does not set its own;
    # it applies only while it is below the booking's fare (see app.services.pricing).
    advance_amount_inr: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Optional badge copy such as "Group Discount Available"; display only, never priced.
    group_discount_label: Mapped[str | None] = mapped_column(String(80), nullable=True)
    # e.g. "6:30 AM at Prince Chowk, near Dehradun Railway Station".
    reporting_time_label: Mapped[str | None] = mapped_column(String(200), nullable=True)
    # Optional Malayalam itinerary & inclusions summary for bilingual sharing.
    malayalam_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Highest point reached, in metres; shown on trip pages and completion certificates.
    max_altitude_m: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Base-camp coordinates for the live weather card; both set or both null.
    latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    weather_location_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("locations.id", ondelete="RESTRICT"),
        index=True,
        nullable=True,
    )
    weather_location_label: Mapped[str | None] = mapped_column(String(120), nullable=True)
    # Optional trail status badge and a short admin note shown with the weather card.
    trail_condition: Mapped[str | None] = mapped_column(String(20), nullable=True)
    trail_status_note: Mapped[str | None] = mapped_column(String(200), nullable=True)
    cover_image_url: Mapped[str] = mapped_column(String(500), nullable=False)
    cover_image_alt: Mapped[str] = mapped_column(String(300), nullable=False)

    gallery_images: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    itinerary: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    # Short "vibe" tags shown on cards and the trek page, e.g. ["Sunrise Summit"].
    vibe_badges: Mapped[list[Any]] = mapped_column(JSON, nullable=False, default=list)
    # Draw the Elevation & Distance Profile from each day's altitude_ft / distance_km.
    show_elevation_profile: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    # Forest-permit treks ask each traveller for an ID photo (stored privately in S3).
    requires_permit: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    inclusions: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    exclusions: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    diet_options: Mapped[list[str]] = mapped_column(
        JSON, nullable=False, default=list, server_default=text("'[]'")
    )
    best_seasons: Mapped[list[str]] = mapped_column(
        JSON, nullable=False, default=list, server_default=text("'[]'")
    )
    pickup_points: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    # Packing checklist grouped by category: [{"category": str, "items": [str, ...]}, ...].
    packing_list: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    # Travel notes keyed by mode: {"bus"?, "train"?, "air"?, "road"?}; null when unset.
    how_to_reach: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    cancellation_policy: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Optional price tiers (e.g. pickup city): [{"id", "name", "pickupLocation", "priceInr",
    # "originalPriceInr"?, "advanceAmountInr"?, "notes"?}, ...]. When non-empty, every booking
    # must choose one and it replaces the batch price.
    packages: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    # Optional gear rate card: [{"id", "name", "rent_price_inr"?, "buy_price_inr"?, "notes"?}].
    gear_items: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)

    # Brochure & PDF customizer (see app.services.brochure).
    brochure_theme: Mapped[str] = mapped_column(
        String(30),
        nullable=False,
        default=BrochureTheme.EMERALD_EXPEDITION.value,
        server_default=BrochureTheme.EMERALD_EXPEDITION.value,
    )
    brochure_cover_layout: Mapped[str] = mapped_column(
        String(30),
        nullable=False,
        default=BrochureCoverLayout.EDITORIAL_COLLAGE.value,
        server_default=BrochureCoverLayout.EDITORIAL_COLLAGE.value,
    )
    # e.g. "Srinagar → Gulmarg → Pahalgam"; printed as a cover pill.
    route_label: Mapped[str | None] = mapped_column(String(200), nullable=True)
    brochure_tagline: Mapped[str | None] = mapped_column(String(200), nullable=True)
    # [{"icon", "label", "value"}, ...] shown in the cover ribbon.
    trip_highlights: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON, nullable=False, default=list
    )
    # [{"city", "nights", "propertyName", "roomBasis"}, ...].
    hotel_details: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    # Per-block visibility map; null keeps the defaults (see BrochureSectionsSchema).
    brochure_sections: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)

    is_featured: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_published: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    availability_status: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=TripAvailability.ACTIVE.value,
        server_default=TripAvailability.ACTIVE.value,
    )
    # Public copy for closed trips, e.g. "Reopens October 2027".
    reopens_label: Mapped[str | None] = mapped_column(String(80), nullable=True)
    seasonal_notice: Mapped[str | None] = mapped_column(String(500), nullable=True)
    # Scheduled publishing window (UTC); null means unbounded.
    publish_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    unpublish_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # SEO metadata for the trip detail page and sitemap.
    seo_title: Mapped[str | None] = mapped_column(String(70), nullable=True)
    seo_description: Mapped[str | None] = mapped_column(String(170), nullable=True)
    seo_image_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    seo_noindex: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )

    categories: Mapped[list["Category"]] = relationship(
        secondary=trip_categories,
        back_populates="trips",
    )
    batches: Mapped[list["Batch"]] = relationship(
        back_populates="trip",
        cascade="all, delete-orphan",
    )


def _utc_now(now: datetime | None = None) -> datetime:
    current = now or datetime.now(UTC)
    if current.tzinfo is None:
        return current.replace(tzinfo=UTC)
    return current


def is_trip_published_now(trip: Trip, *, now: datetime | None = None) -> bool:
    """True when a loaded Trip is currently inside its published window."""
    if not trip.is_published:
        return False
    current = _utc_now(now)
    publish_at = _utc_now(trip.publish_at) if trip.publish_at is not None else None
    unpublish_at = _utc_now(trip.unpublish_at) if trip.unpublish_at is not None else None
    if publish_at is not None and publish_at > current:
        return False
    return not (unpublish_at is not None and unpublish_at <= current)


def published_window(now: datetime | None = None):  # noqa: ANN201 - SQLAlchemy boolean clause
    """Trips switched on and inside their optional [publish_at, unpublish_at) window."""
    current = _utc_now(now)
    return (
        (Trip.is_published.is_(True))
        & (Trip.publish_at.is_(None) | (Trip.publish_at <= current))
        & (Trip.unpublish_at.is_(None) | (Trip.unpublish_at > current))
    )


def publicly_listed(now: datetime | None = None):  # noqa: ANN201 - SQLAlchemy boolean clause
    """Trips that may appear on public pages (published, in window, and not hidden)."""
    return published_window(now) & (Trip.availability_status != TripAvailability.HIDDEN.value)


def open_for_booking(now: datetime | None = None):  # noqa: ANN201 - SQLAlchemy boolean clause
    """Trips whose batches may be listed as bookable and reserved."""
    return published_window(now) & (Trip.availability_status == TripAvailability.ACTIVE.value)
