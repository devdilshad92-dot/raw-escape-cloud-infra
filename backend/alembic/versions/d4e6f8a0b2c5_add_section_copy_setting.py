"""add section copy (stories, trek Q&A and category pill labels) to site settings

Revision ID: d4e6f8a0b2c5
Revises: c3d5e7f9a1b4
Create Date: 2026-12-10 13:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d4e6f8a0b2c5"
down_revision: str | Sequence[str] | None = "c3d5e7f9a1b4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("site_settings", sa.Column("section_copy", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("site_settings", "section_copy")
