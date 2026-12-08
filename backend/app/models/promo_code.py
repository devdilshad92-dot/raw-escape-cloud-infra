import re
import uuid
from datetime import datetime
from enum import StrEnum
from typing import TYPE_CHECKING

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Table,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.trip import Trip


class PromoDiscountType(StrEnum):
    PERCENT = "PERCENT"
    FLAT = "FLAT"


MAX_PROMO_PERCENT = 90
# Codes are stored upper-case: 3–32 letters, digits, hyphens or underscores.
PROMO_CODE_PATTERN = re.compile(r"^[A-Z0-9][A-Z0-9_-]{2,31}$")

promo_code_trips = Table(
    "promo_code_trips",
    Base.metadata,
    Column(
        "promo_code_id",
        Uuid(as_uuid=True),
        ForeignKey("promo_codes.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "trip_id",
        Uuid(as_uuid=True),
        ForeignKey("trips.id", ondelete="CASCADE"),
        primary_key=True,
    ),
)


class PromoCode(TimestampMixin, Base):
    """Admin-managed checkout discount code.

    Usage is not stored as a counter. It is counted from bookings that hold or used the
    code (see `app/services/pricing.py`), so expired or cancelled unpaid reservations free
    their use automatically and late-captured payments are always counted.
    """

    __tablename__ = "promo_codes"
    __table_args__ = (
        CheckConstraint("discount_type IN ('PERCENT', 'FLAT')", name="discount_type_valid"),
        CheckConstraint("discount_value > 0", name="positive_discount_value"),
        CheckConstraint(
            f"discount_type <> 'PERCENT' OR discount_value <= {MAX_PROMO_PERCENT}",
            name="percent_within_limit",
        ),
        CheckConstraint(
            "max_discount_inr IS NULL OR max_discount_inr > 0", name="positive_max_discount"
        ),
        CheckConstraint("min_seats BETWEEN 1 AND 20", name="min_seats_range"),
        CheckConstraint(
            "min_subtotal_inr IS NULL OR min_subtotal_inr >= 0", name="non_negative_min_subtotal"
        ),
        CheckConstraint("max_uses IS NULL OR max_uses > 0", name="positive_max_uses"),
        CheckConstraint(
            "max_uses_per_email IS NULL OR max_uses_per_email > 0",
            name="positive_max_uses_per_email",
        ),
        CheckConstraint(
            "starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at",
            name="valid_window",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    # Stored upper-case; customers may type any case.
    code: Mapped[str] = mapped_column(String(32), unique=True, index=True, nullable=False)
    # Internal note for admins; never shown publicly.
    description: Mapped[str | None] = mapped_column(String(200), nullable=True)
    discount_type: Mapped[str] = mapped_column(String(10), nullable=False)
    discount_value: Mapped[int] = mapped_column(Integer, nullable=False)
    max_discount_inr: Mapped[int | None] = mapped_column(Integer, nullable=True)
    min_seats: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    min_subtotal_inr: Mapped[int | None] = mapped_column(Integer, nullable=True)
    starts_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    max_uses: Mapped[int | None] = mapped_column(Integer, nullable=True)
    max_uses_per_email: Mapped[int | None] = mapped_column(Integer, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    # Empty means the code applies to every trip.
    trips: Mapped[list["Trip"]] = relationship(secondary=promo_code_trips)
