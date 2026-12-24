import uuid
from datetime import date

from sqlalchemy import CheckConstraint, Date, ForeignKey, Integer, String, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class BookingPaymentMilestone(TimestampMixin, Base):
    """One instalment in a group booking's agreed payment schedule.

    Milestones only say what is due and when. Money stays in payments, refunds and the
    booking balance; a milestone's status is worked out from those on every read.
    """

    __tablename__ = "booking_payment_milestones"
    __table_args__ = (
        UniqueConstraint("booking_id", "sequence", name="uq_booking_milestone_sequence"),
        CheckConstraint("amount_inr > 0", name="positive_milestone_amount"),
        CheckConstraint("sequence >= 1", name="positive_milestone_sequence"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    booking_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bookings.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    sequence: Mapped[int] = mapped_column(Integer, nullable=False)
    label: Mapped[str] = mapped_column(String(80), nullable=False)
    due_on: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    amount_inr: Mapped[int] = mapped_column(Integer, nullable=False)
    created_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )
