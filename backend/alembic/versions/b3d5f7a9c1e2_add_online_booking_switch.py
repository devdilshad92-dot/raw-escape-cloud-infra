"""add online booking switch to site settings

Revision ID: b3d5f7a9c1e2
Revises: a2c4e6f8b0d1
Create Date: 2026-12-19 03:30:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b3d5f7a9c1e2"
down_revision: str | Sequence[str] | None = "a2c4e6f8b0d1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "site_settings",
        sa.Column("online_booking_enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.add_column(
        "site_settings",
        sa.Column("online_booking_paused_message", sa.String(length=300), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("site_settings", "online_booking_paused_message")
    op.drop_column("site_settings", "online_booking_enabled")
