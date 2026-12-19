import uuid
from datetime import date, datetime
from enum import StrEnum
from typing import Any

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
    false,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class CancellationPolicyStatus(StrEnum):
    DRAFT = "DRAFT"
    PUBLISHED = "PUBLISHED"
    RETIRED = "RETIRED"


class CancellationKind(StrEnum):
    """Who or what caused the cancellation; each has its own refund rule."""

    CUSTOMER = "CUSTOMER"
    OPERATOR = "OPERATOR"
    WEATHER = "WEATHER"
    NO_SHOW = "NO_SHOW"


class CancellationPolicy(TimestampMixin, Base):
    """One version of the refund rules. Published versions are never edited, only retired.

    No published version means the policy is switched off and staff enter each charge by hand.
    """

    __tablename__ = "cancellation_policies"
    __table_args__ = (
        CheckConstraint(
            "status IN ('DRAFT', 'PUBLISHED', 'RETIRED')", name="valid_policy_status"
        ),
        CheckConstraint(
            "status = 'DRAFT' OR effective_from IS NOT NULL", name="published_has_start"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    # Null applies to every trip; a trip's own policy wins over it.
    trip_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("trips.id", ondelete="CASCADE"), index=True, nullable=True
    )
    status: Mapped[str] = mapped_column(
        String(12), index=True, nullable=False, default=CancellationPolicyStatus.DRAFT.value
    )
    # See CancellationRulesSchema.
    rules: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    effective_from: Mapped[date | None] = mapped_column(Date, nullable=True)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    published_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )


class BookingCancellation(Base):
    """One cancellation of some or all seats, with the figures exactly as confirmed."""

    __tablename__ = "booking_cancellations"
    __table_args__ = (
        UniqueConstraint("booking_id", "idempotency_key", name="uq_booking_cancellations_key"),
        CheckConstraint("seats > 0", name="positive_cancelled_seats"),
        CheckConstraint(
            "charge_inr >= 0 AND charge_inr <= cancelled_value_inr", name="charge_within_value"
        ),
        CheckConstraint("refundable_paise >= 0", name="non_negative_refundable"),
        CheckConstraint(
            "kind IN ('CUSTOMER', 'OPERATOR', 'WEATHER', 'NO_SHOW')",
            name="valid_cancellation_kind",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    booking_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bookings.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    idempotency_key: Mapped[str] = mapped_column(String(64), nullable=False)
    kind: Mapped[str] = mapped_column(String(12), nullable=False)
    reason: Mapped[str] = mapped_column(String(255), nullable=False)
    whole_booking: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    seats: Mapped[int] = mapped_column(Integer, nullable=False)
    days_before: Mapped[int] = mapped_column(Integer, nullable=False)
    # Null when the charge was entered by hand.
    refund_percent: Mapped[int | None] = mapped_column(Integer, nullable=True)
    cancelled_value_inr: Mapped[int] = mapped_column(Integer, nullable=False)
    charge_inr: Mapped[int] = mapped_column(Integer, nullable=False)
    refundable_paise: Mapped[int] = mapped_column(Integer, nullable=False)
    # Part of the refundable money given as travel credit, or sent back to the booking it came from.
    credited_paise: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    # Gear lines given back, and the booking's price figures before and after.
    gear_lines: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    before: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    after: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    created_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
