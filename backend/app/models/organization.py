import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, String, Text, Uuid, func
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


CONTACT_CHANNELS = ("WHATSAPP", "INSTAGRAM", "CALL", "EMAIL", "MEETING", "OTHER")


class OrganizationContactNote(Base):
    """One conversation with an organization's coordinator, as staff recorded it.

    Together with enquiries, quotations, bookings and payments these make the
    organization's timeline, so a handover does not lose what was promised.
    """

    __tablename__ = "organization_contact_notes"
    __table_args__ = (
        CheckConstraint(
            "channel IN ('WHATSAPP', 'INSTAGRAM', 'CALL', 'EMAIL', 'MEETING', 'OTHER')",
            name="valid_channel",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    lead_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("enquiry_leads.id", ondelete="SET NULL"), nullable=True
    )
    booking_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("bookings.id", ondelete="SET NULL"), nullable=True
    )
    channel: Mapped[str] = mapped_column(String(16), nullable=False)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
