"""emergency contact relationship

Revision ID: e3a5b7c9d1f4
Revises: d2f4a6b8c0e3
Create Date: 2026-12-19
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "e3a5b7c9d1f4"
down_revision: str | None = "d2f4a6b8c0e3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "travelers",
        sa.Column("emergency_contact_relationship", sa.String(length=40), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("travelers", "emergency_contact_relationship")
