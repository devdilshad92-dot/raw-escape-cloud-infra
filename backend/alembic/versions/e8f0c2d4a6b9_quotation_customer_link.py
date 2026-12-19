"""quotation customer link and activity

Revision ID: e8f0c2d4a6b9
Revises: d7e9b1c3f5a8
Create Date: 2026-12-20
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "e8f0c2d4a6b9"
down_revision: str | None = "d7e9b1c3f5a8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("quotations", sa.Column("share_token_hash", sa.String(64), nullable=True))
    op.add_column(
        "quotations", sa.Column("share_expires_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.create_unique_constraint(
        op.f("uq_quotations_share_token_hash"), "quotations", ["share_token_hash"]
    )
    op.create_table(
        "quotation_events",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("quotation_id", sa.Uuid(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("option_key", sa.String(4), nullable=True),
        sa.Column("customer_name", sa.String(150), nullable=True),
        sa.Column("message", sa.String(1000), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "kind IN ('OPENED', 'PDF_DOWNLOADED', 'CHANGES_REQUESTED', 'ACCEPTED')",
            name=op.f("ck_quotation_events_valid_kind"),
        ),
        sa.ForeignKeyConstraint(
            ["quotation_id"],
            ["quotations.id"],
            name=op.f("fk_quotation_events_quotation_id_quotations"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_quotation_events")),
    )
    op.create_index(
        op.f("ix_quotation_events_quotation_id"), "quotation_events", ["quotation_id"]
    )
    op.create_index(op.f("ix_quotation_events_created_at"), "quotation_events", ["created_at"])


def downgrade() -> None:
    op.drop_index(op.f("ix_quotation_events_created_at"), table_name="quotation_events")
    op.drop_index(op.f("ix_quotation_events_quotation_id"), table_name="quotation_events")
    op.drop_table("quotation_events")
    op.drop_constraint(op.f("uq_quotations_share_token_hash"), "quotations", type_="unique")
    op.drop_column("quotations", "share_expires_at")
    op.drop_column("quotations", "share_token_hash")
