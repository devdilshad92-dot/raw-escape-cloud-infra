"""add trip packing list

Revision ID: 7c9e1a3b5d64
Revises: 6b8d0f2a4c53
Create Date: 2026-12-09 12:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "7c9e1a3b5d64"
down_revision: str | Sequence[str] | None = "6b8d0f2a4c53"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Existing trips start with an empty checklist.
    op.add_column(
        "trips",
        sa.Column("packing_list", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
    )
    op.alter_column("trips", "packing_list", server_default=None)


def downgrade() -> None:
    op.drop_column("trips", "packing_list")
