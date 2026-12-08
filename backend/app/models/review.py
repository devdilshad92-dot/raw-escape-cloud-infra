import uuid
from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, Integer, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class Review(TimestampMixin, Base):
    """CMS-managed traveller story/review shown on the landing page.

    Entered by administrators from genuine customer feedback. `is_verified` marks reviews
    whose author is confirmed to have travelled with Raw Escape.

    Customers can also submit stories (`source="CUSTOMER"`). Those start hidden and are
    pending approval until an administrator first publishes them (`approved_at`).
    """

    __tablename__ = "reviews"
    __table_args__ = (
        CheckConstraint("rating BETWEEN 1 AND 5", name="rating_range"),
        CheckConstraint("source IN ('ADMIN', 'CUSTOMER')", name="valid_source"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    author_name: Mapped[str] = mapped_column(String(120), nullable=False)
    trip_title: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    rating: Mapped[int] = mapped_column(Integer, nullable=False)
    comment: Mapped[str] = mapped_column(Text, nullable=False)
    is_verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0, index=True)
    source: Mapped[str] = mapped_column(
        String(20), nullable=False, default="ADMIN", server_default="ADMIN"
    )
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Private contact for moderation of customer submissions; never exposed publicly.
    contact_email: Mapped[str | None] = mapped_column(String(255), nullable=True)
