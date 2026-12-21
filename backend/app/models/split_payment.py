"""Per-seat split payment shares and payment allocation rows."""

import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin

SHARE_STATUS_ACTIVE = "ACTIVE"
SHARE_STATUS_CLOSED = "CLOSED"


class BookingShare(TimestampMixin, Base):
    """One seat's share of a booking's remaining balance for a split round."""

    __tablename__ = "booking_shares"
    __table_args__ = (
        CheckConstraint("amount_inr >= 0", name="non_negative_amount_inr"),
        CheckConstraint("paid_inr >= 0", name="non_negative_paid_inr"),
        CheckConstraint("paid_inr <= amount_inr", name="paid_within_amount_inr"),
        CheckConstraint("status IN ('ACTIVE','CLOSED')", name="valid_status"),
        UniqueConstraint(
            "booking_id",
            "split_round",
            "seat_number",
            name="uq_booking_shares_booking_round_seat",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    booking_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bookings.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    traveler_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("travelers.id", ondelete="SET NULL"),
        nullable=True,
    )
    label: Mapped[str] = mapped_column(String(150), nullable=False)
    seat_number: Mapped[int] = mapped_column(Integer, nullable=False)
    amount_inr: Mapped[int] = mapped_column(Integer, nullable=False)
    paid_inr: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    status: Mapped[str] = mapped_column(
        String(12),
        nullable=False,
        default=SHARE_STATUS_ACTIVE,
        server_default=SHARE_STATUS_ACTIVE,
    )
    split_round: Mapped[int] = mapped_column(Integer, nullable=False)
    pay_token_hash: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    pay_token_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class PaymentAllocation(Base):
    """How much of a captured Payment row covers one BookingShare."""

    __tablename__ = "payment_allocations"
    __table_args__ = (
        CheckConstraint("amount_inr > 0", name="positive_amount_inr"),
        UniqueConstraint("payment_id", "share_id", name="uq_payment_allocations_payment_share"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    payment_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("payments.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    share_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("booking_shares.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    amount_inr: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
