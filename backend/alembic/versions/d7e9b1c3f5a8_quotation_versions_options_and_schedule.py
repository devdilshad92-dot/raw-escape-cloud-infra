"""quotation versions, package options, payment schedule and design

Revision ID: d7e9b1c3f5a8
Revises: d1f3a5b7c9e2
Create Date: 2026-12-20
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "d7e9b1c3f5a8"
down_revision: str | None = "d1f3a5b7c9e2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "quotations", sa.Column("design", sa.String(40), server_default="SIMPLE", nullable=False)
    )
    op.add_column(
        "quotations", sa.Column("options", sa.JSON(), server_default="[]", nullable=False)
    )
    op.add_column(
        "quotations", sa.Column("payment_schedule", sa.JSON(), server_default="[]", nullable=False)
    )
    op.add_column(
        "quotations", sa.Column("revision", sa.Integer(), server_default="1", nullable=False)
    )
    op.add_column("quotations", sa.Column("accepted_option_key", sa.String(4), nullable=True))
    op.add_column(
        "quotations", sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.create_check_constraint(
        op.f("ck_quotations_positive_revision"), "quotations", "revision >= 1"
    )

    # Quotations sent before this table existed get no row: what they said was not kept.
    op.create_table(
        "quotation_versions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("quotation_id", sa.Uuid(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("document", sa.JSON(), nullable=False),
        sa.Column("total_inr", sa.Integer(), nullable=False),
        sa.Column("valid_until", sa.Date(), nullable=False),
        sa.Column("pdf_object_key", sa.String(200), nullable=False),
        sa.Column("pdf_sha256", sa.String(64), nullable=False),
        sa.Column("pdf_size_bytes", sa.Integer(), nullable=False),
        sa.Column("issued_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("issued_by_admin_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(
            ["quotation_id"],
            ["quotations.id"],
            name=op.f("fk_quotation_versions_quotation_id_quotations"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["issued_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_quotation_versions_issued_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_quotation_versions")),
        sa.UniqueConstraint("quotation_id", "revision", name="uq_quotation_versions_revision"),
    )
    op.create_index(
        op.f("ix_quotation_versions_quotation_id"), "quotation_versions", ["quotation_id"]
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_quotation_versions_quotation_id"), table_name="quotation_versions")
    op.drop_table("quotation_versions")
    op.drop_constraint(op.f("ck_quotations_positive_revision"), "quotations", type_="check")
    for column in (
        "accepted_at",
        "accepted_option_key",
        "revision",
        "payment_schedule",
        "options",
        "design",
    ):
        op.drop_column("quotations", column)
