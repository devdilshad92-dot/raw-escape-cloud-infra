"""cost estimates and insight settings

Revision ID: c1e3f5a7b9d2
Revises: b0d2f4a6c8e1
Create Date: 2026-12-19 20:08:48.487239
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c1e3f5a7b9d2"
down_revision: str | Sequence[str] | None = "b0d2f4a6c8e1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "batch_cost_estimates",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("batch_id", sa.Uuid(), nullable=False),
        sa.Column("category", sa.String(length=40), nullable=False),
        sa.Column("basis", sa.String(length=14), nullable=False),
        sa.Column("amount_inr", sa.Integer(), nullable=False),
        sa.Column("seats_per_vehicle", sa.Integer(), nullable=True),
        sa.Column("note", sa.String(length=200), nullable=True),
        sa.Column("is_complete", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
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
            "(basis = 'PER_VEHICLE' AND seats_per_vehicle IS NOT NULL AND seats_per_vehicle > 0)"
            " OR (basis IN ('FIXED', 'PER_TRAVELLER') AND seats_per_vehicle IS NULL)",
            name=op.f("ck_batch_cost_estimates_valid_estimate_basis"),
        ),
        sa.CheckConstraint(
            "amount_inr >= 0", name=op.f("ck_batch_cost_estimates_non_negative_estimate")
        ),
        sa.ForeignKeyConstraint(
            ["batch_id"],
            ["batches.id"],
            name=op.f("fk_batch_cost_estimates_batch_id_batches"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_batch_cost_estimates")),
    )
    op.create_index(
        op.f("ix_batch_cost_estimates_batch_id"), "batch_cost_estimates", ["batch_id"], unique=False
    )
    op.add_column("site_settings", sa.Column("insights_config", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("site_settings", "insights_config")
    op.drop_index(op.f("ix_batch_cost_estimates_batch_id"), table_name="batch_cost_estimates")
    op.drop_table("batch_cost_estimates")
