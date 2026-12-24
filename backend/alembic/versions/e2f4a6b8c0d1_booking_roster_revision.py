"""Add bookings.roster_revision for stale roster save protection.

Revision ID: e2f4a6b8c0d1
Revises: d1e3f5a7b9c2
Create Date: 2026-12-21
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "e2f4a6b8c0d1"
down_revision: str | None = "d1e3f5a7b9c2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "bookings",
        sa.Column("roster_revision", sa.Integer(), nullable=False, server_default="0"),
    )


def downgrade() -> None:
    op.drop_column("bookings", "roster_revision")
