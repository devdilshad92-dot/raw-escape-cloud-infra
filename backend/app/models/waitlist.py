import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.batch import Batch
    from app.models.booking import Booking


OFFER_STATUSES = ("WAITING", "OFFERED", "ACCEPTED", "DECLINED", "EXPIRED")


class BatchWaitlistEntry(TimestampMixin, Base):
    """A traveller waiting for seats on a sold-out departure batch.

    When seats reopen, eligible entries move from WAITING to OFFERED with a held seat
    count in `batch.reserved_seats` and a hashed single-link token (`offer_token_hash`).
    """

    __tablename__ = "batch_waitlist_entries"
    __table_args__ = (
        UniqueConstraint("batch_id", "email", name="uq_batch_waitlist_entries_batch_id_email"),
        CheckConstraint("seats_requested BETWEEN 1 AND 20", name="seats_requested_range"),
        CheckConstraint(
            "offer_status IN ('WAITING','OFFERED','ACCEPTED','DECLINED','EXPIRED')",
            name="valid_offer_status",
        ),
        Index(
            "ix_batch_waitlist_entries_batch_offer_created",
            "batch_id",
            "offer_status",
            "created_at",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    batch_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("batches.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    email: Mapped[str] = mapped_column(String(255), nullable=False)
    phone: Mapped[str] = mapped_column(String(32), nullable=False)
    seats_requested: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    whatsapp_opt_in: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    notified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    notification_status: Mapped[str | None] = mapped_column(String(80), nullable=True)
    offer_status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="WAITING", server_default="WAITING"
    )
    offer_token_hash: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    offered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    offer_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    offer_closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    offer_booking_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bookings.id", ondelete="SET NULL"),
        nullable=True,
    )

    batch: Mapped["Batch"] = relationship()
    offer_booking: Mapped["Booking | None"] = relationship(foreign_keys=[offer_booking_id])
