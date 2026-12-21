import uuid
from datetime import datetime
from enum import StrEnum
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    false,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.booking import Booking


class PaymentPurpose(StrEnum):
    """What a payment pays for: the booking itself, or gear added after confirmation."""

    BOOKING = "BOOKING"
    ADDONS = "ADDONS"
    BALANCE = "BALANCE"


class Payment(TimestampMixin, Base):
    """Provider payment order and capture record kept separate from booking state."""

    __tablename__ = "payments"
    __table_args__ = (
        CheckConstraint("amount_paise > 0", name="positive_amount_paise"),
        CheckConstraint("fee_paise >= 0", name="non_negative_fee_paise"),
        CheckConstraint("tax_paise >= 0", name="non_negative_tax_paise"),
        CheckConstraint(
            "purpose IN ('BOOKING', 'ADDONS', 'BALANCE')", name="valid_payment_purpose"
        ),
        Index(
            "ix_payments_booking_idempotency_key",
            "booking_id",
            "idempotency_key",
            unique=True,
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    booking_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bookings.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    provider: Mapped[str] = mapped_column(String(30), nullable=False, default="razorpay")
    provider_order_id: Mapped[str] = mapped_column(
        String(120), unique=True, index=True, nullable=False
    )
    provider_payment_id: Mapped[str | None] = mapped_column(
        String(120), unique=True, index=True, nullable=True
    )
    amount_paise: Mapped[int] = mapped_column(Integer, nullable=False)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    fee_paise: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tax_paise: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(30), index=True, nullable=False, default="CREATED")
    signature_verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    failure_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    captured_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    purpose: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=PaymentPurpose.BOOKING.value,
        server_default=PaymentPurpose.BOOKING.value,
    )
    # For ADDONS payments: the gear lines priced when the order was created, applied to the
    # booking only once the capture is verified.
    addon_lines: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON, nullable=True)
    reconciled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reconciled_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )
    settlement_reference: Mapped[str | None] = mapped_column(String(120), nullable=True)
    proof_object_key: Mapped[str | None] = mapped_column(String(300), nullable=True)
    payer_label: Mapped[str | None] = mapped_column(String(150), nullable=True)
    idempotency_key: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # sha256 of the staff request that used idempotency_key, so a replay must match exactly.
    idempotency_fingerprint: Mapped[str | None] = mapped_column(String(64), nullable=True)
    share_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("booking_shares.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )

    booking: Mapped["Booking"] = relationship(back_populates="payments")
    refunds: Mapped[list["Refund"]] = relationship(back_populates="payment")


class Refund(TimestampMixin, Base):
    """Refund request and completion record linked to a payment and booking."""

    __tablename__ = "refunds"
    __table_args__ = (
        CheckConstraint("amount_paise > 0", name="positive_refund_paise"),
        CheckConstraint(
            "method IS NULL OR method IN ('CASH', 'UPI', 'BANK_TRANSFER')",
            name="valid_refund_method",
        ),
        UniqueConstraint("booking_id", "idempotency_key", name="uq_refunds_booking_key"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    booking_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bookings.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    payment_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("payments.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    provider_refund_id: Mapped[str | None] = mapped_column(
        String(120), unique=True, index=True, nullable=True
    )
    amount_paise: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(30), index=True, nullable=False, default="PENDING")
    reason: Mapped[str | None] = mapped_column(String(255), nullable=True)
    requested_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # How staff returned the money outside Razorpay; null for a Razorpay refund.
    method: Mapped[str | None] = mapped_column(String(20), nullable=True)
    # Staff request key for Razorpay refunds: a repeated submit returns this same row.
    idempotency_key: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # The travellers are still coming, so returning all the money must not free their seats.
    keep_seats: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )

    # The cancellation this money is returned for, when there is one.
    cancellation_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("booking_cancellations.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )

    booking: Mapped["Booking"] = relationship(back_populates="refunds")
    payment: Mapped["Payment"] = relationship(back_populates="refunds")


class WebhookEvent(Base):
    """Idempotency ledger for payment/notification provider webhook deliveries."""

    __tablename__ = "webhook_events"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    provider: Mapped[str] = mapped_column(String(30), nullable=False, default="razorpay")
    event_id: Mapped[str] = mapped_column(String(150), unique=True, index=True, nullable=False)
    event_type: Mapped[str] = mapped_column(String(100), index=True, nullable=False)
    payload_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(30), nullable=False, default="PROCESSED")
    processed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
