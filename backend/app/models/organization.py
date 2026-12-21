import uuid

from sqlalchemy import CheckConstraint, Index, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin

ORGANIZATION_TYPES = ("COLLEGE", "COMPANY")


class Organization(TimestampMixin, Base):
    """A college or company that books groups, kept apart from its coordinator and payers.

    Leads, quotations and bookings link here; their own organization text stays as a
    snapshot of what was typed at the time. Payers stay on payments (``payer_label``) and
    the coordinator on the booking, so none of the three is inferred from another.
    """

    __tablename__ = "organizations"
    __table_args__ = (
        CheckConstraint("kind IN ('COLLEGE', 'COMPANY')", name="valid_kind"),
        Index("ix_organizations_normalized_name", "normalized_name"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    # Lower-cased, punctuation-free name used only to suggest possible duplicates.
    normalized_name: Mapped[str] = mapped_column(String(150), nullable=False)
    kind: Mapped[str] = mapped_column(String(10), nullable=False)
    city: Mapped[str | None] = mapped_column(String(80), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
