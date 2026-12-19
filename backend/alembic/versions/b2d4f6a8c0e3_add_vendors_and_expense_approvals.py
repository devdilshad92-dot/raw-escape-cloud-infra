"""Add vendors, vendor bills/payments, expense approvals, and payment reconciliation columns.

Revision ID: b2d4f6a8c0e3
Revises: a1c3e5f7b9d2
Create Date: 2026-12-19
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "b2d4f6a8c0e3"
down_revision: str | None = "a1c3e5f7b9d2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "vendors",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("name", sa.String(length=150), nullable=False),
        sa.Column("category", sa.String(length=32), nullable=False),
        sa.Column("contact_name", sa.String(length=150), nullable=True),
        sa.Column("phone", sa.String(length=16), nullable=True),
        sa.Column("payment_details", sa.String(length=300), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("is_active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "category IN ('TRANSPORT', 'STAY', 'FOOD', 'GUIDE', 'GEAR', 'PERMIT', 'OTHER')",
            name="valid_vendor_category",
        ),
        sa.PrimaryKeyConstraint("id"),
    )

    op.create_table(
        "vendor_bills",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("vendor_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("batch_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("bill_number", sa.String(length=60), nullable=True),
        sa.Column("description", sa.String(length=200), nullable=False),
        sa.Column("amount_paise", sa.BigInteger(), nullable=False),
        sa.Column("bill_date", sa.Date(), nullable=False),
        sa.Column("due_date", sa.Date(), nullable=True),
        sa.Column("finance_entry_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("created_by_admin_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("amount_paise > 0", name="positive_vendor_bill_amount"),
        sa.ForeignKeyConstraint(["vendor_id"], ["vendors.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["batch_id"], ["batches.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["finance_entry_id"], ["finance_entries.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["created_by_admin_id"], ["admin_users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("finance_entry_id"),
    )
    op.create_index(op.f("ix_vendor_bills_vendor_id"), "vendor_bills", ["vendor_id"])
    op.create_index(op.f("ix_vendor_bills_batch_id"), "vendor_bills", ["batch_id"])
    op.create_index(op.f("ix_vendor_bills_due_date"), "vendor_bills", ["due_date"])
    op.create_index(
        "uq_vendor_bills_vendor_bill_number",
        "vendor_bills",
        ["vendor_id", "bill_number"],
        unique=True,
        postgresql_where=sa.text("bill_number IS NOT NULL"),
    )

    op.create_table(
        "vendor_payments",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("bill_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("amount_paise", sa.BigInteger(), nullable=False),
        sa.Column("method", sa.String(length=20), nullable=False),
        sa.Column("reference", sa.String(length=120), nullable=True),
        sa.Column("paid_on", sa.Date(), nullable=False),
        sa.Column("idempotency_key", sa.String(length=64), nullable=False),
        sa.Column("created_by_admin_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("amount_paise > 0", name="positive_vendor_payment_amount"),
        sa.CheckConstraint(
            "method IN ('CASH', 'UPI', 'BANK_TRANSFER')", name="valid_vendor_payment_method"
        ),
        sa.ForeignKeyConstraint(["bill_id"], ["vendor_bills.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["created_by_admin_id"], ["admin_users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("idempotency_key"),
    )
    op.create_index(op.f("ix_vendor_payments_bill_id"), "vendor_payments", ["bill_id"])

    op.add_column(
        "finance_entries",
        sa.Column(
            "approval_status",
            sa.String(length=10),
            server_default="APPROVED",
            nullable=False,
        ),
    )
    op.add_column(
        "finance_entries",
        sa.Column("decided_by_admin_id", sa.Uuid(as_uuid=True), nullable=True),
    )
    op.add_column(
        "finance_entries",
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "finance_entries",
        sa.Column("decision_note", sa.String(length=300), nullable=True),
    )
    op.create_index(
        op.f("ix_finance_entries_approval_status"), "finance_entries", ["approval_status"]
    )
    op.create_check_constraint(
        op.f("ck_finance_entries_valid_finance_approval_status"),
        "finance_entries",
        "approval_status IN ('PENDING', 'APPROVED', 'REJECTED')",
    )
    op.create_foreign_key(
        op.f("fk_finance_entries_decided_by_admin_id_admin_users"),
        "finance_entries",
        "admin_users",
        ["decided_by_admin_id"],
        ["id"],
        ondelete="SET NULL",
    )

    op.add_column(
        "payments",
        sa.Column("reconciled_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "payments",
        sa.Column("reconciled_by_admin_id", sa.Uuid(as_uuid=True), nullable=True),
    )
    op.add_column(
        "payments",
        sa.Column("settlement_reference", sa.String(length=120), nullable=True),
    )
    op.create_foreign_key(
        op.f("fk_payments_reconciled_by_admin_id_admin_users"),
        "payments",
        "admin_users",
        ["reconciled_by_admin_id"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint(
        op.f("fk_payments_reconciled_by_admin_id_admin_users"), "payments", type_="foreignkey"
    )
    op.drop_column("payments", "settlement_reference")
    op.drop_column("payments", "reconciled_by_admin_id")
    op.drop_column("payments", "reconciled_at")

    op.drop_constraint(
        op.f("fk_finance_entries_decided_by_admin_id_admin_users"),
        "finance_entries",
        type_="foreignkey",
    )
    op.drop_constraint(
        op.f("ck_finance_entries_valid_finance_approval_status"),
        "finance_entries",
        type_="check",
    )
    op.drop_index(op.f("ix_finance_entries_approval_status"), table_name="finance_entries")
    op.drop_column("finance_entries", "decision_note")
    op.drop_column("finance_entries", "decided_at")
    op.drop_column("finance_entries", "decided_by_admin_id")
    op.drop_column("finance_entries", "approval_status")

    op.drop_index(op.f("ix_vendor_payments_bill_id"), table_name="vendor_payments")
    op.drop_table("vendor_payments")

    op.drop_index("uq_vendor_bills_vendor_bill_number", table_name="vendor_bills")
    op.drop_index(op.f("ix_vendor_bills_due_date"), table_name="vendor_bills")
    op.drop_index(op.f("ix_vendor_bills_batch_id"), table_name="vendor_bills")
    op.drop_index(op.f("ix_vendor_bills_vendor_id"), table_name="vendor_bills")
    op.drop_table("vendor_bills")

    op.drop_table("vendors")
