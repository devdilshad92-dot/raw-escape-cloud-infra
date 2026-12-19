"""Customer portal change requests."""

import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class ChangeRequestKind(StrEnum):
    DATE_CHANGE = "DATE_CHANGE"
    CANCELLATION = "CANCELLATION"
    DETAILS = "DETAILS"
    OTHER = "OTHER"


class ChangeRequestStatus(StrEnum):
    OPEN = "OPEN"
    APPROVED = "APPROVED"
    DECLINED = "DECLINED"
    DONE = "DONE"


class ChangeRequest(TimestampMixin, Base):
    """Customer-submitted change request on a booking; staff handle execution separately."""

    __tablename__ = "change_requests"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('DATE_CHANGE', 'CANCELLATION', 'DETAILS', 'OTHER')",
            name="valid_kind",
        ),
        CheckConstraint(
            "status IN ('OPEN', 'APPROVED', 'DECLINED', 'DONE')",
            name="valid_status",
        ),
        Index("ix_change_requests_booking_status", "booking_id", "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    booking_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bookings.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    message: Mapped[str] = mapped_column(String(1000), nullable=False)
    status: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=ChangeRequestStatus.OPEN.value,
        server_default=ChangeRequestStatus.OPEN.value,
    )
    staff_note: Mapped[str | None] = mapped_column(String(500), nullable=True)
    handled_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )
    handled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
