"""add trip packages and the booking package snapshot

Revision ID: c2d4e6f8a013
Revises: b1c3d5e7f902
Create Date: 2026-12-09 21:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c2d4e6f8a013"
down_revision: str | Sequence[str] | None = "b1c3d5e7f902"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "trips",
        sa.Column("packages", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
    )
    op.alter_column("trips", "packages", server_default=None)
    op.add_column("bookings", sa.Column("package_id", sa.String(length=40), nullable=True))
    op.add_column("bookings", sa.Column("package_name", sa.String(length=80), nullable=True))
    op.add_column(
        "bookings", sa.Column("package_pickup_location", sa.String(length=150), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("bookings", "package_pickup_location")
    op.drop_column("bookings", "package_name")
    op.drop_column("bookings", "package_id")
    op.drop_column("trips", "packages")
