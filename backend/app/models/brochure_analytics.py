"""Privacy-preserving daily counters for public brochure PDF downloads.

Stores aggregate counts only: no IP address, user agent, email, phone, or person IDs.
"""

import uuid
from datetime import date

from sqlalchemy import Date, ForeignKey, Index, Integer, String, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class BrochureDownloadDaily(Base):
    """Aggregate public brochure PDF downloads per day (IST), trip, edition, and placement."""

    __tablename__ = "brochure_download_daily"
    __table_args__ = (
        UniqueConstraint(
            "day",
            "trip_id",
            "edition",
            "source",
            name="uq_brochure_download_daily_day_trip_edition_source",
        ),
        Index("ix_brochure_download_daily_day", "day"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    day: Mapped[date] = mapped_column(Date, nullable=False)
    trip_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("trips.id", ondelete="CASCADE"),
        nullable=False,
    )
    edition: Mapped[str] = mapped_column(String(30), nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False)
    download_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
    )
