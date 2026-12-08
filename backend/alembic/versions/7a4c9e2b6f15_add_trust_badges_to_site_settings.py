"""add trust badges to site settings

Revision ID: 7a4c9e2b6f15
Revises: 5d7e2f4a1b63
Create Date: 2026-12-08 22:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "7a4c9e2b6f15"
down_revision: str | Sequence[str] | None = "5d7e2f4a1b63"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Server default backfills existing rows; the ORM default handles new inserts.
    op.add_column(
        "site_settings",
        sa.Column("trust_badges", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
    )
    op.alter_column("site_settings", "trust_badges", server_default=None)


def downgrade() -> None:
    op.drop_column("site_settings", "trust_badges")
