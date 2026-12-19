"""Vendor master, vendor bills, and append-only vendor payments."""

import uuid
from datetime import date, datetime
from enum import StrEnum

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class VendorCategory(StrEnum):
    """Operational supplier categories."""

    TRANSPORT = "TRANSPORT"
    STAY = "STAY"
    FOOD = "FOOD"
    GUIDE = "GUIDE"
    GEAR = "GEAR"
    PERMIT = "PERMIT"
    OTHER = "OTHER"


class VendorPaymentMethod(StrEnum):
    """Allowed settlement modes for vendor payments."""

    CASH = "CASH"
    UPI = "UPI"
    BANK_TRANSFER = "BANK_TRANSFER"


VENDOR_BILL_TO_EXPENSE_CATEGORY: dict[str, str] = {
    VendorCategory.TRANSPORT.value: "TAXI_JEEP",
    VendorCategory.STAY.value: "RESORT_FOOD",
    VendorCategory.FOOD.value: "RESORT_FOOD",
    VendorCategory.GUIDE.value: "LOCAL_GUIDE",
}


class Vendor(TimestampMixin, Base):
    """Supplier/vendor master record. Deactivate with is_active=False instead of deleting."""

    __tablename__ = "vendors"
    __table_args__ = (
        CheckConstraint(
            "category IN ('TRANSPORT', 'STAY', 'FOOD', 'GUIDE', 'GEAR', 'PERMIT', 'OTHER')",
            name="valid_vendor_category",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    contact_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    phone: Mapped[str | None] = mapped_column(String(16), nullable=True)
    payment_details: Mapped[str | None] = mapped_column(String(300), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )


class VendorBill(TimestampMixin, Base):
    """One payable bill from a vendor, optionally linked to a batch expense ledger line."""

    __tablename__ = "vendor_bills"
    __table_args__ = (
        CheckConstraint("amount_paise > 0", name="positive_vendor_bill_amount"),
        Index(
            "uq_vendor_bills_vendor_bill_number",
            "vendor_id",
            "bill_number",
            unique=True,
            postgresql_where=text("bill_number IS NOT NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    vendor_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("vendors.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    batch_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("batches.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    bill_number: Mapped[str | None] = mapped_column(String(60), nullable=True)
    description: Mapped[str] = mapped_column(String(200), nullable=False)
    amount_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    bill_date: Mapped[date] = mapped_column(Date, nullable=False)
    due_date: Mapped[date | None] = mapped_column(Date, index=True, nullable=True)
    finance_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("finance_entries.id", ondelete="SET NULL"),
        unique=True,
        nullable=True,
    )
    created_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class VendorPayment(Base):
    """Append-only payment recorded against a vendor bill."""

    __tablename__ = "vendor_payments"
    __table_args__ = (
        CheckConstraint("amount_paise > 0", name="positive_vendor_payment_amount"),
        CheckConstraint(
            "method IN ('CASH', 'UPI', 'BANK_TRANSFER')", name="valid_vendor_payment_method"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    bill_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("vendor_bills.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    amount_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    method: Mapped[str] = mapped_column(String(20), nullable=False)
    reference: Mapped[str | None] = mapped_column(String(120), nullable=True)
    paid_on: Mapped[date] = mapped_column(Date, nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    created_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
    voided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    voided_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )
    void_reason: Mapped[str | None] = mapped_column(String(300), nullable=True)
