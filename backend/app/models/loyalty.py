"""Loyalty ledger entries (balance is always SUM(points); no stored counter)."""

import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class LoyaltyEntryKind(StrEnum):
    EARN = "EARN"
    REDEEM = "REDEEM"
    REVERSAL = "REVERSAL"
    ADJUST = "ADJUST"
    EXPIRE = "EXPIRE"


class LoyaltyEntry(Base):
    """Immutable loyalty point transaction tied to a customer and optionally a booking."""

    __tablename__ = "loyalty_entries"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('EARN', 'REDEEM', 'REVERSAL', 'ADJUST', 'EXPIRE')",
            name="valid_kind",
        ),
        CheckConstraint("points <> 0", name="non_zero_points"),
        Index(
            "uq_loyalty_entries_booking_earn",
            "booking_id",
            "kind",
            unique=True,
            postgresql_where=text("kind = 'EARN' AND booking_id IS NOT NULL"),
            sqlite_where=text("kind = 'EARN' AND booking_id IS NOT NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    customer_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("customers.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    booking_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bookings.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    points: Mapped[int] = mapped_column(Integer, nullable=False)
    note: Mapped[str | None] = mapped_column(String(200), nullable=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
