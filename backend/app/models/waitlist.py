import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.batch import Batch


class BatchWaitlistEntry(TimestampMixin, Base):
    """A traveller waiting for seats on a sold-out departure batch.

    `notified_at` is set once seats reopened and a notification was attempted (sent or
    skipped); `notification_status` records the outcome so staff can follow up manually.
    """

    __tablename__ = "batch_waitlist_entries"
    __table_args__ = (
        UniqueConstraint("batch_id", "email", name="uq_batch_waitlist_entries_batch_id_email"),
        CheckConstraint("seats_requested BETWEEN 1 AND 20", name="seats_requested_range"),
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

    batch: Mapped["Batch"] = relationship()
