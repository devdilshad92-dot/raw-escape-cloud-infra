"""Add invoicing_config, billing_counters, and billing_documents tables.

Revision ID: b2d4f6a8c0e2
Revises: a1c3e5f7b9d1
Create Date: 2026-12-19 15:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b2d4f6a8c0e2"
down_revision: str | None = "a1c3e5f7b9d1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("site_settings", sa.Column("invoicing_config", sa.JSON(), nullable=True))

    op.create_table(
        "billing_counters",
        sa.Column("prefix", sa.String(length=8), nullable=False),
        sa.Column("fy_start_year", sa.Integer(), nullable=False),
        sa.Column("last_number", sa.Integer(), server_default="0", nullable=False),
        sa.CheckConstraint(
            "last_number >= 0",
            name=op.f("ck_billing_counters_non_negative_last_number"),
        ),
        sa.PrimaryKeyConstraint("prefix", "fy_start_year", name=op.f("pk_billing_counters")),
    )

    op.create_table(
        "billing_documents",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("state", sa.String(length=10), nullable=False),
        sa.Column("number", sa.String(length=24), nullable=True),
        sa.Column("fy_start_year", sa.Integer(), nullable=True),
        sa.Column("booking_id", sa.Uuid(), nullable=False),
        sa.Column("payment_id", sa.Uuid(), nullable=True),
        sa.Column("refund_id", sa.Uuid(), nullable=True),
        sa.Column("amount_paise", sa.BigInteger(), nullable=False),
        sa.Column("taxable_paise", sa.BigInteger(), server_default="0", nullable=False),
        sa.Column("cgst_paise", sa.BigInteger(), server_default="0", nullable=False),
        sa.Column("sgst_paise", sa.BigInteger(), server_default="0", nullable=False),
        sa.Column("igst_paise", sa.BigInteger(), server_default="0", nullable=False),
        sa.Column("is_gst", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("snapshot", sa.JSON(), nullable=True),
        sa.Column("issue_date", sa.Date(), nullable=True),
        sa.Column("issued_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("issued_by_admin_id", sa.Uuid(), nullable=True),
        sa.Column("void_reason", sa.String(length=300), nullable=True),
        sa.Column("voided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("voided_by_admin_id", sa.Uuid(), nullable=True),
        sa.Column("replaces_document_id", sa.Uuid(), nullable=True),
        sa.Column("share_token_hash", sa.String(length=64), nullable=True),
        sa.Column("share_expires_at", sa.DateTime(timezone=True), nullable=True),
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
            "kind IN ('INVOICE', 'PAYMENT_RECEIPT', 'REFUND_RECEIPT')",
            name=op.f("ck_billing_documents_valid_kind"),
        ),
        sa.CheckConstraint(
            "state IN ('DRAFT', 'ISSUED', 'VOID')",
            name=op.f("ck_billing_documents_valid_state"),
        ),
        sa.CheckConstraint(
            "amount_paise >= 0 AND taxable_paise >= 0 AND cgst_paise >= 0"
            " AND sgst_paise >= 0 AND igst_paise >= 0",
            name=op.f("ck_billing_documents_non_negative_amounts"),
        ),
        sa.CheckConstraint(
            "(kind = 'INVOICE' AND payment_id IS NULL AND refund_id IS NULL)"
            " OR (kind = 'PAYMENT_RECEIPT' AND payment_id IS NOT NULL AND refund_id IS NULL)"
            " OR (kind = 'REFUND_RECEIPT' AND refund_id IS NOT NULL AND payment_id IS NULL)",
            name=op.f("ck_billing_documents_subject_matches_kind"),
        ),
        sa.CheckConstraint(
            "(state = 'DRAFT' AND kind = 'INVOICE' AND number IS NULL)"
            " OR (state <> 'DRAFT' AND number IS NOT NULL AND issued_at IS NOT NULL)",
            name=op.f("ck_billing_documents_state_matches_fields"),
        ),
        sa.ForeignKeyConstraint(
            ["booking_id"],
            ["bookings.id"],
            name=op.f("fk_billing_documents_booking_id_bookings"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["issued_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_billing_documents_issued_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["payment_id"],
            ["payments.id"],
            name=op.f("fk_billing_documents_payment_id_payments"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["refund_id"],
            ["refunds.id"],
            name=op.f("fk_billing_documents_refund_id_refunds"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["replaces_document_id"],
            ["billing_documents.id"],
            name=op.f("fk_billing_documents_replaces_document_id_billing_documents"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["voided_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_billing_documents_voided_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_billing_documents")),
        sa.UniqueConstraint("number", name=op.f("uq_billing_documents_number")),
        sa.UniqueConstraint(
            "share_token_hash", name=op.f("uq_billing_documents_share_token_hash")
        ),
    )
    op.create_index(
        op.f("ix_billing_documents_booking_id"), "billing_documents", ["booking_id"], unique=False
    )
    op.create_index(
        op.f("ix_billing_documents_issue_date"), "billing_documents", ["issue_date"], unique=False
    )
    op.create_index(
        op.f("ix_billing_documents_kind"), "billing_documents", ["kind"], unique=False
    )
    op.create_index(
        "uq_billing_documents_live_invoice",
        "billing_documents",
        ["booking_id"],
        unique=True,
        postgresql_where=sa.text("kind = 'INVOICE' AND state <> 'VOID'"),
    )
    op.create_index(
        "uq_billing_documents_live_payment",
        "billing_documents",
        ["payment_id"],
        unique=True,
        postgresql_where=sa.text("payment_id IS NOT NULL AND state <> 'VOID'"),
    )
    op.create_index(
        "uq_billing_documents_live_refund",
        "billing_documents",
        ["refund_id"],
        unique=True,
        postgresql_where=sa.text("refund_id IS NOT NULL AND state <> 'VOID'"),
    )


def downgrade() -> None:
    op.drop_index("uq_billing_documents_live_refund", table_name="billing_documents")
    op.drop_index("uq_billing_documents_live_payment", table_name="billing_documents")
    op.drop_index("uq_billing_documents_live_invoice", table_name="billing_documents")
    op.drop_index(op.f("ix_billing_documents_kind"), table_name="billing_documents")
    op.drop_index(op.f("ix_billing_documents_issue_date"), table_name="billing_documents")
    op.drop_index(op.f("ix_billing_documents_booking_id"), table_name="billing_documents")
    op.drop_table("billing_documents")
    op.drop_table("billing_counters")
    op.drop_column("site_settings", "invoicing_config")
