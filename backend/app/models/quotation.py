import uuid
from datetime import date, datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import (
    JSON,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
    Uuid,
    event,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class QuotationStatus(StrEnum):
    DRAFT = "DRAFT"
    SENT = "SENT"
    ACCEPTED = "ACCEPTED"
    DECLINED = "DECLINED"


_VALID_STATUSES = ", ".join(f"'{member.value}'" for member in QuotationStatus)


class Quotation(TimestampMixin, Base):
    """Non-binding price quotation sent to a prospect or customer. Reserves no seats."""

    __tablename__ = "quotations"
    __table_args__ = (
        CheckConstraint("seat_count > 0", name="positive_seat_count"),
        CheckConstraint(
            "complimentary_seats >= 0 AND complimentary_seats < seat_count",
            name="complimentary_seats",
        ),
        CheckConstraint("discount_inr >= 0", name="non_negative_discount"),
        CheckConstraint("total_inr >= 0", name="non_negative_total"),
        CheckConstraint(f"status IN ({_VALID_STATUSES})", name="valid_status"),
        CheckConstraint("revision >= 1", name="positive_revision"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    reference: Mapped[str] = mapped_column(String(20), unique=True, index=True, nullable=False)
    lead_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("enquiry_leads.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    customer_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("customers.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    customer_name: Mapped[str] = mapped_column(String(150), nullable=False)
    customer_phone: Mapped[str | None] = mapped_column(String(16), nullable=True)
    organization_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("organizations.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    trip_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("trips.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    batch_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("batches.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    seat_count: Mapped[int] = mapped_column(Integer, nullable=False)
    complimentary_seats: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    items: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    discount_inr: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    total_inr: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    valid_until: Mapped[date] = mapped_column(Date, nullable=False)
    status: Mapped[str] = mapped_column(
        String(10), nullable=False, default=QuotationStatus.DRAFT.value, index=True
    )
    note: Mapped[str | None] = mapped_column(String(500), nullable=True)
    # SIMPLE, or the brochure template this quotation is printed with.
    design: Mapped[str] = mapped_column(
        String(40), nullable=False, default="SIMPLE", server_default="SIMPLE"
    )
    # Alternative packages. Empty means `items` is the only offer; otherwise `items`,
    # `discount_inr` and `total_inr` mirror the recommended (later the accepted) one.
    options: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON, nullable=False, default=list, server_default="[]"
    )
    payment_schedule: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON, nullable=False, default=list, server_default="[]"
    )
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    accepted_option_key: Mapped[str | None] = mapped_column(String(4), nullable=True)
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Only the hash of the customer link's token is kept.
    share_token_hash: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    share_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )


class QuotationEventKind(StrEnum):
    OPENED = "OPENED"
    PDF_DOWNLOADED = "PDF_DOWNLOADED"
    CHANGES_REQUESTED = "CHANGES_REQUESTED"
    ACCEPTED = "ACCEPTED"


_VALID_EVENTS = ", ".join(f"'{member.value}'" for member in QuotationEventKind)


class QuotationEvent(Base):
    """What a customer did on their quotation link. No IP address or device is recorded."""

    __tablename__ = "quotation_events"
    __table_args__ = (CheckConstraint(f"kind IN ({_VALID_EVENTS})", name="valid_kind"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    quotation_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("quotations.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    revision: Mapped[int] = mapped_column(Integer, nullable=False)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    option_key: Mapped[str | None] = mapped_column(String(4), nullable=True)
    customer_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    message: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), index=True, nullable=False
    )


class QuotationVersion(Base):
    """What one issued revision said: its content and the exact PDF. Never changed afterwards."""

    __tablename__ = "quotation_versions"
    __table_args__ = (
        UniqueConstraint("quotation_id", "revision", name="uq_quotation_versions_revision"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    quotation_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("quotations.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    revision: Mapped[int] = mapped_column(Integer, nullable=False)
    document: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    total_inr: Mapped[int] = mapped_column(Integer, nullable=False)
    valid_until: Mapped[date] = mapped_column(Date, nullable=False)
    pdf_object_key: Mapped[str] = mapped_column(String(200), nullable=False)
    pdf_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    pdf_size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    issued_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )


@event.listens_for(QuotationVersion, "before_update")
def _protect_issued_quotation(_mapper: Any, _connection: Any, _target: QuotationVersion) -> None:
    raise ValueError("An issued quotation version cannot be changed.")
