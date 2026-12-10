"""add trip default advance, group discount label, reporting time and Malayalam summary

Revision ID: a7c9e1b3d5f8
Revises: f6a8b0c2d4e7
Create Date: 2026-12-10 21:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a7c9e1b3d5f8"
down_revision: str | Sequence[str] | None = "f6a8b0c2d4e7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("trips", sa.Column("advance_amount_inr", sa.Integer(), nullable=True))
    op.add_column("trips", sa.Column("group_discount_label", sa.String(length=80), nullable=True))
    op.add_column("trips", sa.Column("reporting_time_label", sa.String(length=200), nullable=True))
    op.add_column("trips", sa.Column("malayalam_summary", sa.Text(), nullable=True))
    op.create_check_constraint(
        op.f("ck_trips_positive_trip_advance"),
        "trips",
        "advance_amount_inr IS NULL OR advance_amount_inr > 0",
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_trips_positive_trip_advance"), "trips", type_="check")
    op.drop_column("trips", "malayalam_summary")
    op.drop_column("trips", "reporting_time_label")
    op.drop_column("trips", "group_discount_label")
    op.drop_column("trips", "advance_amount_inr")
