"""Message templates, messaging history log (no body stored), and manual WhatsApp campaigns."""

import uuid
from datetime import datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    String,
    Uuid,
    func,
    true,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin

# Why a follow-up message was opened; consent is checked for each one before it is logged.
FOLLOW_UP_PURPOSES = (
    "ABANDONED_CHECKOUT",
    "REVIEW_REQUEST",
    "INACTIVE_CUSTOMER",
    "QUOTE_EXPIRING",
    # Reminders about a booking the traveller already has.
    "BALANCE_REMINDER",
    "ROSTER_REMINDER",
    "DEPARTURE_UPDATE",
)


class MessageTemplateKind(StrEnum):
    BOOKING = "BOOKING"
    BALANCE = "BALANCE"
    DEPARTURE = "DEPARTURE"
    FOLLOW_UP = "FOLLOW_UP"
    CAMPAIGN = "CAMPAIGN"


class MessageChannel(StrEnum):
    WHATSAPP_MANUAL = "WHATSAPP_MANUAL"
    WHATSAPP_API = "WHATSAPP_API"


class MessageStatus(StrEnum):
    OPENED = "OPENED"
    PENDING = "PENDING"
    SENT = "SENT"
    FAILED = "FAILED"
    SKIPPED = "SKIPPED"


class CampaignStatus(StrEnum):
    DRAFT = "DRAFT"
    ACTIVE = "ACTIVE"
    DONE = "DONE"


class MessageTemplate(TimestampMixin, Base):
    """Reusable message template with validated placeholders."""

    __tablename__ = "message_templates"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('BOOKING', 'BALANCE', 'DEPARTURE', 'FOLLOW_UP', 'CAMPAIGN')",
            name="valid_kind",
        ),
        CheckConstraint("language IN ('en', 'ml')", name="valid_language"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    body: Mapped[str] = mapped_column(String(1000), nullable=False)
    # English or Malayalam; staff pick the one the coordinator prefers.
    language: Mapped[str] = mapped_column(
        String(2), nullable=False, default="en", server_default="en"
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )


class Campaign(TimestampMixin, Base):
    """Manual WhatsApp campaign targeting consenting, non-merged customers."""

    __tablename__ = "campaigns"
    __table_args__ = (
        CheckConstraint(
            "status IN ('DRAFT', 'ACTIVE', 'DONE')",
            name="valid_status",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    segment: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    template_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("message_templates.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default=CampaignStatus.DRAFT.value, server_default="DRAFT"
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )


class MessageLog(Base):
    """Audit row for manual wa.me opens and automated WhatsApp API sends (body is never stored)."""

    __tablename__ = "message_log"
    __table_args__ = (
        CheckConstraint(
            "channel IN ('WHATSAPP_MANUAL', 'WHATSAPP_API')",
            name="valid_channel",
        ),
        CheckConstraint(
            "status IN ('OPENED', 'PENDING', 'SENT', 'FAILED', 'SKIPPED')",
            name="valid_status",
        ),
        CheckConstraint(
            "delivery_status IS NULL OR delivery_status IN ('SENT', 'DELIVERED', 'READ', 'FAILED')",
            name="valid_delivery_status",
        ),
        CheckConstraint(
            "purpose IS NULL OR purpose IN "
            "('ABANDONED_CHECKOUT', 'REVIEW_REQUEST', 'INACTIVE_CUSTOMER', 'QUOTE_EXPIRING', "
            "'BALANCE_REMINDER', 'ROSTER_REMINDER', 'DEPARTURE_UPDATE')",
            name="valid_purpose",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    customer_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("customers.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    booking_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bookings.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    lead_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("enquiry_leads.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    template_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("message_templates.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    campaign_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("campaigns.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    channel: Mapped[str] = mapped_column(String(20), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    purpose: Mapped[str | None] = mapped_column(String(24), nullable=True)
    # Automated sends only. The key stops a retry from sending the same message twice.
    idempotency_key: Mapped[str | None] = mapped_column(String(120), unique=True, nullable=True)
    provider_message_id: Mapped[str | None] = mapped_column(String(128), unique=True, nullable=True)
    # Moves forward only (SENT, DELIVERED, READ) from Meta's signed status updates.
    delivery_status: Mapped[str | None] = mapped_column(String(12), nullable=True)
    delivery_updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Why a send was skipped or failed (a reason code, never message text).
    failure_code: Mapped[str | None] = mapped_column(String(60), nullable=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
