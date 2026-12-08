import uuid
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Column,
    ForeignKey,
    Integer,
    String,
    Table,
    Text,
    Uuid,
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


class Trip(TimestampMixin, Base):
    """CMS-managed trek or expedition catalog entry."""

    __tablename__ = "trips"
    __table_args__ = (
        CheckConstraint("base_price_inr >= 0", name="non_negative_base_price"),
        CheckConstraint(
            "original_price_inr IS NULL OR original_price_inr > base_price_inr",
            name="original_price_above_base_price",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    slug: Mapped[str] = mapped_column(String(120), unique=True, index=True, nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    location_summary: Mapped[str] = mapped_column(String(200), nullable=False)
    duration_label: Mapped[str] = mapped_column(String(60), nullable=False)
    difficulty: Mapped[str] = mapped_column(String(40), nullable=False, default="Moderate")
    short_description: Mapped[str | None] = mapped_column(Text, nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    base_price_inr: Mapped[int] = mapped_column(Integer, nullable=False)
    # Optional genuine pre-discount reference price, shown struck through publicly.
    original_price_inr: Mapped[int | None] = mapped_column(Integer, nullable=True)
    cover_image_url: Mapped[str] = mapped_column(String(500), nullable=False)
    cover_image_alt: Mapped[str] = mapped_column(String(300), nullable=False)

    gallery_images: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    itinerary: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    inclusions: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    exclusions: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    pickup_points: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)

    is_featured: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_published: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    categories: Mapped[list["Category"]] = relationship(
        secondary=trip_categories,
        back_populates="trips",
    )
    batches: Mapped[list["Batch"]] = relationship(
        back_populates="trip",
        cascade="all, delete-orphan",
    )
