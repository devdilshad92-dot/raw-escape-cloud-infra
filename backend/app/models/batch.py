import uuid
from datetime import UTC, date, datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.clock import BUSINESS_TZ
from app.models.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.trip import Trip

BOOKING_CLOSED_MESSAGE = (
    "Online booking for this departure has closed. "
    "Message us on WhatsApp to check for seats."
)


def end_of_day_ist(day: date) -> datetime:
    """Return 23:59:59.999999 IST on `day` converted to UTC."""
    end = datetime(day.year, day.month, day.day, 23, 59, 59, 999999, tzinfo=BUSINESS_TZ)
    return end.astimezone(UTC)


def _utc_datetime(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def is_batch_booking_closed(batch: "Batch", *, now: datetime | None = None) -> bool:
    """True when online booking cutoff is set and has passed (timezone-safe)."""
    if batch.booking_closes_at is None:
        return False
    current = now if now is not None else datetime.now(UTC)
    return _utc_datetime(current) >= _utc_datetime(batch.booking_closes_at)


class Batch(TimestampMixin, Base):
    """Scheduled departure batch for a trip with DB-enforced seat capacity."""

    __tablename__ = "batches"
    __table_args__ = (
        UniqueConstraint("trip_id", "batch_code", name="uq_batches_trip_id_batch_code"),
        CheckConstraint("price_inr >= 0", name="non_negative_price"),
        CheckConstraint(
            "original_price_inr IS NULL OR original_price_inr > price_inr",
            name="original_price_above_price",
        ),
        CheckConstraint(
            "advance_amount_inr IS NULL"
            " OR (advance_amount_inr > 0 AND advance_amount_inr < price_inr)",
            name="advance_below_price",
        ),
        CheckConstraint("total_seats > 0", name="positive_total_seats"),
        CheckConstraint("booked_seats >= 0", name="non_negative_booked_seats"),
        CheckConstraint("reserved_seats >= 0", name="non_negative_reserved_seats"),
        CheckConstraint("blocked_seats >= 0", name="non_negative_blocked_seats"),
        CheckConstraint(
            "booked_seats + reserved_seats + blocked_seats <= total_seats",
            name="seats_within_capacity",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    trip_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("trips.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    batch_code: Mapped[str] = mapped_column(String(60), nullable=False)
    start_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False)
    price_inr: Mapped[int] = mapped_column(Integer, nullable=False)
    # Optional genuine pre-discount reference price, shown struck through publicly.
    original_price_inr: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Optional per-seat advance deposit; when set, checkout may collect this instead of the
    # full price and the rest becomes the booking's balance due.
    advance_amount_inr: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Short tags for this departure only, e.g. ["Full Moon Batch"]; cards add the trip's.
    vibe_badges: Mapped[list[Any]] = mapped_column(JSON, nullable=False, default=list)
    total_seats: Mapped[int] = mapped_column(Integer, nullable=False)
    booked_seats: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    reserved_seats: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    blocked_seats: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    blocked_seats_note: Mapped[str | None] = mapped_column(String(160), nullable=True)
    booking_closes_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    status: Mapped[str] = mapped_column(String(30), nullable=False, default="OPEN")
    is_published: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    # Trek leader / operations manager running this departure (drives per-trip fees).
    coordinator_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )

    trip: Mapped["Trip"] = relationship(back_populates="batches")

    @property
    def seats_filled(self) -> int:
        """Total confirmed and temporarily held seats."""
        return self.booked_seats + self.reserved_seats

    @property
    def seats_left(self) -> int:
        """Remaining bookable seats for this batch."""
        return max(
            0, self.total_seats - self.booked_seats - self.reserved_seats - self.blocked_seats
        )

    @property
    def public_seats_filled(self) -> int:
        """Public filled count matching total_seats - seats_left (hides blocked seats)."""
        return self.total_seats - self.seats_left
