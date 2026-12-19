import uuid
from datetime import date, datetime
from enum import StrEnum

from sqlalchemy import BigInteger, CheckConstraint, Date, DateTime, ForeignKey, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class ReimbursementMethod(StrEnum):
    """How a staff member's out-of-pocket expense was paid back."""

    CASH = "CASH"
    UPI = "UPI"
    BANK_TRANSFER = "BANK_TRANSFER"


class FinanceApprovalStatus(StrEnum):
    """Approval lifecycle for ledger lines; PENDING/REJECTED are excluded from totals."""

    PENDING = "PENDING"
    APPROVED = "APPROVED"
    REJECTED = "REJECTED"


class FinanceEntryKind(StrEnum):
    """Ledger line kinds. Booking revenue is never entered here: it comes from payments."""

    EXPENSE = "EXPENSE"  # actual trip cost, always tied to a batch
    MARGIN = "MARGIN"  # ancillary income (ticket margins), optionally tied to a batch
    OVERHEAD = "OVERHEAD"  # monthly business overhead, never tied to a batch


FINANCE_CATEGORIES: dict[str, tuple[str, ...]] = {
    FinanceEntryKind.EXPENSE.value: (
        "RESORT_FOOD",
        "LOCAL_GUIDE",
        "TAXI_JEEP",
        "TRAIN_TICKETS",
        "COORDINATOR",
        "OTHER",
    ),
    FinanceEntryKind.MARGIN.value: (
        "TRAIN_TICKET_MARGIN",
        "FLIGHT_TICKET_MARGIN",
        "OTHER_MARGIN",
    ),
    FinanceEntryKind.OVERHEAD.value: ("MARKETING", "SALARY", "OTHER"),
}


class FinanceEntry(TimestampMixin, Base):
    """One itemized expense, ancillary margin or overhead line, stored in integer paise."""

    __tablename__ = "finance_entries"
    __table_args__ = (
        CheckConstraint("amount_paise > 0", name="positive_finance_amount"),
        CheckConstraint(
            "kind IN ('EXPENSE', 'MARGIN', 'OVERHEAD')", name="valid_finance_entry_kind"
        ),
        CheckConstraint(
            "(kind = 'EXPENSE' AND batch_id IS NOT NULL) "
            "OR (kind = 'OVERHEAD' AND batch_id IS NULL) "
            "OR kind = 'MARGIN'",
            name="finance_entry_batch_scope",
        ),
        CheckConstraint(
            "approval_status IN ('PENDING', 'APPROVED', 'REJECTED')",
            name="valid_finance_approval_status",
        ),
        CheckConstraint(
            "reimbursement_method IS NULL OR "
            "reimbursement_method IN ('CASH', 'UPI', 'BANK_TRANSFER')",
            name="valid_reimbursement_method",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    kind: Mapped[str] = mapped_column(String(16), index=True, nullable=False)
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    batch_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("batches.id", ondelete="CASCADE"),
        index=True,
        nullable=True,
    )
    amount_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    entry_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    note: Mapped[str | None] = mapped_column(String(300), nullable=True)
    receipt_object_key: Mapped[str | None] = mapped_column(String(300), nullable=True)
    created_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )
    updated_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )
    approval_status: Mapped[str] = mapped_column(
        String(10),
        index=True,
        nullable=False,
        default=FinanceApprovalStatus.APPROVED.value,
        server_default=FinanceApprovalStatus.APPROVED.value,
    )
    decided_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    decision_note: Mapped[str | None] = mapped_column(String(300), nullable=True)
    paid_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    reimbursed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), index=True, nullable=True
    )
    reimbursed_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )
    reimbursement_method: Mapped[str | None] = mapped_column(String(20), nullable=True)
    reimbursement_reference: Mapped[str | None] = mapped_column(String(120), nullable=True)
