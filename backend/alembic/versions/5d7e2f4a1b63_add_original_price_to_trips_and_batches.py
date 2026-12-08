"""add optional original (reference) price to trips and batches

Revision ID: 5d7e2f4a1b63
Revises: 8c2e5b1a9d30
Create Date: 2026-12-08 21:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "5d7e2f4a1b63"
down_revision: str | Sequence[str] | None = "8c2e5b1a9d30"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("trips", sa.Column("original_price_inr", sa.Integer(), nullable=True))
    op.create_check_constraint(
        op.f("ck_trips_original_price_above_base_price"),
        "trips",
        "original_price_inr IS NULL OR original_price_inr > base_price_inr",
    )
    op.add_column("batches", sa.Column("original_price_inr", sa.Integer(), nullable=True))
    op.create_check_constraint(
        op.f("ck_batches_original_price_above_price"),
        "batches",
        "original_price_inr IS NULL OR original_price_inr > price_inr",
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_batches_original_price_above_price"), "batches", type_="check")
    op.drop_column("batches", "original_price_inr")
    op.drop_constraint(op.f("ck_trips_original_price_above_base_price"), "trips", type_="check")
    op.drop_column("trips", "original_price_inr")
