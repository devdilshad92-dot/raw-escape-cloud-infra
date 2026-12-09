"""add trip availability status, reopening label and seasonal notice

Revision ID: b2c4d6e8f0a3
Revises: a1b3c5d7e9f2
Create Date: 2026-12-10 11:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b2c4d6e8f0a3"
down_revision: str | Sequence[str] | None = "a1b3c5d7e9f2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "trips",
        sa.Column(
            "availability_status", sa.String(length=20), nullable=False, server_default="ACTIVE"
        ),
    )
    op.add_column("trips", sa.Column("reopens_label", sa.String(length=80), nullable=True))
    op.add_column("trips", sa.Column("seasonal_notice", sa.String(length=500), nullable=True))
    op.create_check_constraint(
        op.f("ck_trips_valid_availability_status"),
        "trips",
        "availability_status IN ('ACTIVE', 'SEASONALLY_CLOSED', 'HIDDEN')",
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_trips_valid_availability_status"), "trips", type_="check")
    op.drop_column("trips", "seasonal_notice")
    op.drop_column("trips", "reopens_label")
    op.drop_column("trips", "availability_status")
