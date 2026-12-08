import uuid
from datetime import date, datetime

from sqlalchemy import Date, DateTime, ForeignKey, Integer, String, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class TrekCertificate(Base):
    """Completion certificate for one traveller on a completed booking.

    Trip and traveller details are snapshots taken at issue time, so later CMS edits never
    change what a certificate says. `code` is the unguessable public verification code.
    """

    __tablename__ = "trek_certificates"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    code: Mapped[str] = mapped_column(String(20), unique=True, index=True, nullable=False)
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
    traveler_name: Mapped[str] = mapped_column(String(150), nullable=False)
    trip_title: Mapped[str] = mapped_column(String(200), nullable=False)
    batch_code: Mapped[str] = mapped_column(String(60), nullable=False)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False)
    duration_label: Mapped[str] = mapped_column(String(60), nullable=False)
    max_altitude_m: Mapped[int | None] = mapped_column(Integer, nullable=True)
    issued_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
