import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Integer, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.admin import AdminUser
    from app.models.batch import Batch
    from app.models.booking import Booking
    from app.models.enquiry_lead import EnquiryLead
    from app.models.quotation import Quotation


SEAT_HOLD_STATUSES = ("ACTIVE", "RELEASED", "EXPIRED", "CONVERTED")


class SeatHold(TimestampMixin, Base):
    """Named, time-limited institutional seat hold backed by ``batches.blocked_seats``.

    While ``status == 'ACTIVE'``, ``seats`` are included in ``batch.blocked_seats``.
    Releasing, expiring, or converting the hold subtracts ``seats`` from
    ``batch.blocked_seats`` in the same transaction under the batch row lock.
    """

    __tablename__ = "seat_holds"
    __table_args__ = (
        CheckConstraint("seats >= 1 AND seats <= 500", name="seats_range"),
        CheckConstraint(
            "status IN ('ACTIVE','RELEASED','EXPIRED','CONVERTED')",
            name="valid_status",
        ),
        Index("ix_seat_holds_status_expires_at", "status", "expires_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    batch_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("batches.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    label: Mapped[str] = mapped_column(String(150), nullable=False)
    seats: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(
        String(12), nullable=False, default="ACTIVE", server_default="ACTIVE"
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    lead_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("enquiry_leads.id", ondelete="SET NULL"),
        nullable=True,
    )
    quotation_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("quotations.id", ondelete="SET NULL"),
        nullable=True,
    )
    note: Mapped[str | None] = mapped_column(String(300), nullable=True)
    created_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    converted_booking_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bookings.id", ondelete="SET NULL"),
        nullable=True,
    )

    batch: Mapped["Batch"] = relationship()
    lead: Mapped["EnquiryLead | None"] = relationship(foreign_keys=[lead_id])
    quotation: Mapped["Quotation | None"] = relationship(foreign_keys=[quotation_id])
    created_by: Mapped["AdminUser | None"] = relationship(foreign_keys=[created_by_admin_id])
    converted_booking: Mapped["Booking | None"] = relationship(foreign_keys=[converted_booking_id])
