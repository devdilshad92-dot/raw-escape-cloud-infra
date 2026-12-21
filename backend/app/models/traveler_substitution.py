import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class TravelerSubstitution(Base):
    """One person replacing another on a booked seat.

    The old traveller row is retired (``cancelled_at`` set, no ``cancellation_id``) and keeps
    everything that belonged to that person: waiver signatures, ID photos, invitation links.
    The new row starts clean. Only names are recorded here, never ID numbers or phones.
    """

    __tablename__ = "traveler_substitutions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    booking_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bookings.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    old_traveler_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("travelers.id", ondelete="SET NULL"), nullable=True
    )
    new_traveler_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("travelers.id", ondelete="SET NULL"), nullable=True
    )
    old_name: Mapped[str] = mapped_column(String(150), nullable=False)
    new_name: Mapped[str] = mapped_column(String(150), nullable=False)
    reason: Mapped[str] = mapped_column(String(200), nullable=False)
    admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
