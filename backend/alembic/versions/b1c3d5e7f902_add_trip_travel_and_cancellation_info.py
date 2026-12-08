"""add trip how-to-reach notes and cancellation policy

Revision ID: b1c3d5e7f902
Revises: a0b2c4d6e8f1
Create Date: 2026-12-09 19:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b1c3d5e7f902"
down_revision: str | Sequence[str] | None = "a0b2c4d6e8f1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("trips", sa.Column("how_to_reach", sa.JSON(), nullable=True))
    op.add_column("trips", sa.Column("cancellation_policy", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("trips", "cancellation_policy")
    op.drop_column("trips", "how_to_reach")
