"""travel handbook wording

Revision ID: ab12cd34ef56
Revises: f9a1b3c5d7e0
Create Date: 2026-12-20
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "ab12cd34ef56"
down_revision: str | None = "f9a1b3c5d7e0"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("site_settings", sa.Column("handbook_copy", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("site_settings", "handbook_copy")
