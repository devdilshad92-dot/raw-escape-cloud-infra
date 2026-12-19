"""Reusable location library records and directional place links."""

import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    false,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class LocationType(StrEnum):
    """Supported place classifications in the location library."""

    COUNTRY = "COUNTRY"
    STATE = "STATE"
    DISTRICT = "DISTRICT"
    REGION = "REGION"
    CITY = "CITY"
    VILLAGE = "VILLAGE"
    DESTINATION = "DESTINATION"
    PEAK = "PEAK"
    PASS = "PASS"
    BASE_CAMP = "BASE_CAMP"
    CAMPSITE = "CAMPSITE"
    TREK_START = "TREK_START"
    TREK_END = "TREK_END"
    VIEWPOINT = "VIEWPOINT"
    WATERFALL = "WATERFALL"
    LAKE = "LAKE"
    BEACH = "BEACH"
    FOREST_CHECKPOINT = "FOREST_CHECKPOINT"
    PICKUP_POINT = "PICKUP_POINT"
    DROP_POINT = "DROP_POINT"
    RAILWAY_STATION = "RAILWAY_STATION"
    AIRPORT = "AIRPORT"
    ACCOMMODATION = "ACCOMMODATION"
    HOSPITAL = "HOSPITAL"
    EMERGENCY_SERVICE = "EMERGENCY_SERVICE"
    CUSTOM = "CUSTOM"


class LocationStatus(StrEnum):
    """Verification state for a library place."""

    REVIEW = "REVIEW"
    VERIFIED = "VERIFIED"


class LocationRelation(StrEnum):
    """Directed relation kinds between two library places."""

    BASE_CAMP = "BASE_CAMP"
    SUMMIT = "SUMMIT"
    START = "START"
    END = "END"
    PICKUP = "PICKUP"
    STAY = "STAY"
    NEARBY = "NEARBY"


class Location(TimestampMixin, Base):
    """Reusable place record for trek editing. Archived rather than deleted."""

    __tablename__ = "locations"
    __table_args__ = (
        CheckConstraint("status IN ('REVIEW', 'VERIFIED')", name="valid_location_status"),
        CheckConstraint(
            "latitude IS NULL OR (latitude >= -90 AND latitude <= 90)",
            name="valid_location_latitude",
        ),
        CheckConstraint(
            "longitude IS NULL OR (longitude >= -180 AND longitude <= 180)",
            name="valid_location_longitude",
        ),
        CheckConstraint(
            "(latitude IS NULL) = (longitude IS NULL)",
            name="location_coordinate_pair",
        ),
        CheckConstraint(
            "elevation_m IS NULL OR (elevation_m >= -500 AND elevation_m <= 9000)",
            name="valid_location_elevation",
        ),
        CheckConstraint(
            "parent_id IS NULL OR parent_id <> id",
            name="location_not_self_parent",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    alt_names: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    types: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    parent_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("locations.id", ondelete="RESTRICT"),
        index=True,
        nullable=True,
    )
    country: Mapped[str | None] = mapped_column(String(80), nullable=True)
    country_code: Mapped[str | None] = mapped_column(String(2), nullable=True)
    state: Mapped[str | None] = mapped_column(String(80), nullable=True)
    districts: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    region: Mapped[str | None] = mapped_column(String(120), nullable=True)
    town: Mapped[str | None] = mapped_column(String(120), nullable=True)
    latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    elevation_m: Mapped[int | None] = mapped_column(Integer, nullable=True)
    timezone: Mapped[str | None] = mapped_column(String(64), nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    source: Mapped[str | None] = mapped_column(String(200), nullable=True)
    source_reference: Mapped[str | None] = mapped_column(String(300), nullable=True)
    status: Mapped[str] = mapped_column(
        String(10),
        nullable=False,
        default=LocationStatus.REVIEW.value,
        index=True,
    )
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    verified_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )
    is_public: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    search_text: Mapped[str] = mapped_column(Text, nullable=False)
    created_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )


class LocationLink(Base):
    """Directed relation link between two places in the library."""

    __tablename__ = "location_links"
    __table_args__ = (
        CheckConstraint(
            "relation IN ('BASE_CAMP', 'SUMMIT', 'START', 'END', 'PICKUP', 'STAY', 'NEARBY')",
            name="valid_location_relation",
        ),
        CheckConstraint("location_id <> related_id", name="location_link_not_self"),
        UniqueConstraint("location_id", "related_id", "relation", name="uq_location_links_triple"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    location_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("locations.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    related_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("locations.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    relation: Mapped[str] = mapped_column(String(12), nullable=False)
