"""Billing document counters and immutable issued invoices / payment & refund receipts."""

import uuid
from datetime import date, datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Uuid,
    event,
    false,
    func,
    inspect,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class BillingDocumentKind(StrEnum):
    INVOICE = "INVOICE"
    PAYMENT_RECEIPT = "PAYMENT_RECEIPT"
    REFUND_RECEIPT = "REFUND_RECEIPT"


class BillingDocumentState(StrEnum):
    DRAFT = "DRAFT"
    ISSUED = "ISSUED"
    VOID = "VOID"


_IMMUTABLE_FIELDS: tuple[str, ...] = (
    "snapshot",
    "number",
    "amount_paise",
    "taxable_paise",
    "cgst_paise",
    "sgst_paise",
    "igst_paise",
    "is_gst",
    "issue_date",
    "kind",
)


class BillingCounter(Base):
    """Transactional sequential counter per (prefix, Indian financial year start year)."""

    __tablename__ = "billing_counters"
    __table_args__ = (
        CheckConstraint("last_number >= 0", name="non_negative_last_number"),
    )

    prefix: Mapped[str] = mapped_column(String(8), primary_key=True)
    fy_start_year: Mapped[int] = mapped_column(Integer, primary_key=True)
    last_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )


class BillingImageKind(StrEnum):
    SIGNATURE = "SIGNATURE"
    STAMP = "STAMP"


class BillingImage(Base):
    """A signature or stamp printed on issued documents.

    Kept in the database, not in public media, so nobody can copy it from a link. Rows are never
    changed: an issued document keeps pointing at the image it was issued with.
    """

    __tablename__ = "billing_images"
    __table_args__ = (
        CheckConstraint("kind IN ('SIGNATURE', 'STAMP')", name="valid_billing_image_kind"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    kind: Mapped[str] = mapped_column(String(12), nullable=False)
    png_data: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    created_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class BillingDocument(TimestampMixin, Base):
    """Snapshot-based invoice, payment receipt, or refund receipt."""

    __tablename__ = "billing_documents"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('INVOICE', 'PAYMENT_RECEIPT', 'REFUND_RECEIPT')",
            name="valid_kind",
        ),
        CheckConstraint(
            "state IN ('DRAFT', 'ISSUED', 'VOID')",
            name="valid_state",
        ),
        CheckConstraint(
            "amount_paise >= 0 AND taxable_paise >= 0 AND cgst_paise >= 0"
            " AND sgst_paise >= 0 AND igst_paise >= 0",
            name="non_negative_amounts",
        ),
        CheckConstraint(
            "(kind = 'INVOICE' AND payment_id IS NULL AND refund_id IS NULL)"
            " OR (kind = 'PAYMENT_RECEIPT' AND payment_id IS NOT NULL AND refund_id IS NULL)"
            " OR (kind = 'REFUND_RECEIPT' AND refund_id IS NOT NULL AND payment_id IS NULL)",
            name="subject_matches_kind",
        ),
        CheckConstraint(
            "(state = 'DRAFT' AND kind = 'INVOICE' AND number IS NULL)"
            " OR (state <> 'DRAFT' AND number IS NOT NULL AND issued_at IS NOT NULL)",
            name="state_matches_fields",
        ),
        Index(
            "uq_billing_documents_live_invoice",
            "booking_id",
            unique=True,
            postgresql_where=text("kind = 'INVOICE' AND state <> 'VOID'"),
            sqlite_where=text("kind = 'INVOICE' AND state <> 'VOID'"),
        ),
        Index(
            "uq_billing_documents_live_payment",
            "payment_id",
            unique=True,
            postgresql_where=text("payment_id IS NOT NULL AND state <> 'VOID'"),
            sqlite_where=text("payment_id IS NOT NULL AND state <> 'VOID'"),
        ),
        Index(
            "uq_billing_documents_live_refund",
            "refund_id",
            unique=True,
            postgresql_where=text("refund_id IS NOT NULL AND state <> 'VOID'"),
            sqlite_where=text("refund_id IS NOT NULL AND state <> 'VOID'"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    kind: Mapped[str] = mapped_column(String(20), index=True, nullable=False)
    state: Mapped[str] = mapped_column(String(10), nullable=False)
    number: Mapped[str | None] = mapped_column(String(24), unique=True, nullable=True)
    fy_start_year: Mapped[int | None] = mapped_column(Integer, nullable=True)

    booking_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bookings.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    payment_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("payments.id", ondelete="RESTRICT"),
        nullable=True,
    )
    refund_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("refunds.id", ondelete="RESTRICT"),
        nullable=True,
    )

    amount_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    taxable_paise: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=0, server_default="0"
    )
    cgst_paise: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=0, server_default="0"
    )
    sgst_paise: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=0, server_default="0"
    )
    igst_paise: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=0, server_default="0"
    )
    is_gst: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )

    snapshot: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    issue_date: Mapped[date | None] = mapped_column(Date, index=True, nullable=True)
    issued_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    issued_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )

    void_reason: Mapped[str | None] = mapped_column(String(300), nullable=True)
    voided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    voided_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )
    replaces_document_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("billing_documents.id", ondelete="SET NULL"),
        nullable=True,
    )

    share_token_hash: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    share_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


@event.listens_for(BillingDocument, "before_update")
def _protect_issued_billing_document(
    _mapper: Any, _connection: Any, target: BillingDocument
) -> None:
    """Prevent changing core fields once a document has been ISSUED or VOID."""
    state = inspect(target)
    state_history = state.attrs.state.history
    previous_state = state_history.deleted[0] if state_history.deleted else target.state
    if previous_state not in {BillingDocumentState.ISSUED.value, BillingDocumentState.VOID.value}:
        return

    if previous_state == BillingDocumentState.VOID.value and target.state != previous_state:
        raise ValueError("A VOID billing document cannot change state.")
    if (
        previous_state == BillingDocumentState.ISSUED.value
        and target.state == BillingDocumentState.DRAFT.value
    ):
        raise ValueError("An ISSUED billing document cannot revert to DRAFT.")

    for field in _IMMUTABLE_FIELDS:
        history = state.attrs[field].history
        if not history.has_changes():
            continue
        if history.deleted and history.added and history.deleted[0] == history.added[0]:
            continue
        raise ValueError(f"Cannot modify '{field}' on an {previous_state} billing document.")


@event.listens_for(BillingDocument, "before_delete")
def _protect_delete_billing_document(
    _mapper: Any, _connection: Any, target: BillingDocument
) -> None:
    """Only DRAFT billing documents may be hard-deleted."""
    if target.state != BillingDocumentState.DRAFT.value:
        raise ValueError("Only DRAFT billing documents can be deleted.")
