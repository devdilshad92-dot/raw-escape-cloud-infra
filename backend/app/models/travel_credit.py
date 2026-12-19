import uuid
from datetime import date, datetime
from enum import StrEnum

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin


class TravelCreditEntryKind(StrEnum):
    ISSUE = "ISSUE"
    REDEEM = "REDEEM"
    RESTORE = "RESTORE"
    CANCEL = "CANCEL"


class TravelCredit(TimestampMixin, Base):
    """Money owed back to a customer that they chose to keep for a later trek.

    What is left is always the sum of its entries. Nothing here is cash received.
    """

    __tablename__ = "travel_credits"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    code: Mapped[str] = mapped_column(String(20), unique=True, index=True, nullable=False)
    customer_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("customers.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    source_booking_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bookings.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    cancellation_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("booking_cancellations.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    # Last day it can be used, in India time.
    expires_on: Mapped[date] = mapped_column(Date, nullable=False)
    note: Mapped[str | None] = mapped_column(String(255), nullable=True)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )

    entries: Mapped[list["TravelCreditEntry"]] = relationship(
        back_populates="credit", order_by="TravelCreditEntry.created_at"
    )


class TravelCreditEntry(Base):
    """Append-only history of one credit: positive adds to it, negative uses it."""

    __tablename__ = "travel_credit_entries"
    __table_args__ = (
        CheckConstraint(
            "(kind IN ('ISSUE', 'RESTORE') AND amount_paise > 0)"
            " OR (kind IN ('REDEEM', 'CANCEL') AND amount_paise < 0)",
            name="credit_entry_sign",
        ),
        UniqueConstraint("booking_id", "idempotency_key", name="uq_travel_credit_entries_key"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    credit_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("travel_credits.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    booking_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bookings.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    kind: Mapped[str] = mapped_column(String(10), nullable=False)
    amount_paise: Mapped[int] = mapped_column(Integer, nullable=False)
    idempotency_key: Mapped[str | None] = mapped_column(String(64), nullable=True)
    note: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    credit: Mapped[TravelCredit] = relationship(back_populates="entries")


class BookingTransfer(Base):
    """One move to another departure: the whole booking, or some seats as a new booking."""

    __tablename__ = "booking_transfers"
    __table_args__ = (
        CheckConstraint("seats > 0", name="positive_moved_seats"),
        CheckConstraint(
            "moved_paise >= 0 AND returned_paise >= 0 AND returned_paise <= moved_paise",
            name="valid_moved_money",
        ),
        UniqueConstraint("booking_id", "idempotency_key", name="uq_booking_transfers_key"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    booking_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bookings.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    # The booking made for a part move; null when the whole booking moved.
    new_booking_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bookings.id", ondelete="RESTRICT"),
        index=True,
        nullable=True,
    )
    from_batch_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("batches.id", ondelete="RESTRICT"), nullable=False
    )
    to_batch_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("batches.id", ondelete="RESTRICT"), nullable=False
    )
    seats: Mapped[int] = mapped_column(Integer, nullable=False)
    old_fare_inr: Mapped[int] = mapped_column(Integer, nullable=False)
    new_fare_inr: Mapped[int] = mapped_column(Integer, nullable=False)
    # Money already paid that went with the moved seats, and any later sent back.
    moved_paise: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    returned_paise: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    reason: Mapped[str] = mapped_column(String(255), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(64), nullable=False)
    created_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class GearFulfilmentStatus(StrEnum):
    NOT_ISSUED = "NOT_ISSUED"
    ISSUED = "ISSUED"
    RETURNED = "RETURNED"
    DELIVERED = "DELIVERED"


class GearFulfilment(Base):
    """Where a booking's gear is. No row means nobody has recorded it yet."""

    __tablename__ = "gear_fulfilments"
    __table_args__ = (
        CheckConstraint(
            "status IN ('NOT_ISSUED', 'ISSUED', 'RETURNED', 'DELIVERED')",
            name="valid_gear_status",
        ),
        UniqueConstraint("booking_id", "item_id", "mode", name="uq_gear_fulfilments_line"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    booking_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("bookings.id", ondelete="CASCADE"), nullable=False
    )
    item_id: Mapped[str] = mapped_column(String(40), nullable=False)
    mode: Mapped[str] = mapped_column(String(8), nullable=False)
    status: Mapped[str] = mapped_column(String(12), nullable=False)
    updated_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
