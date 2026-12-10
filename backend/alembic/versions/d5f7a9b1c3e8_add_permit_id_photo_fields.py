"""add trip requires_permit flag and traveller ID photo object key

Revision ID: d5f7a9b1c3e8
Revises: c4e6a8b0d2f7
Create Date: 2026-12-11 14:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "d5f7a9b1c3e8"
down_revision: str | Sequence[str] | None = "c4e6a8b0d2f7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "trips",
        sa.Column("requires_permit", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "travelers", sa.Column("id_photo_object_key", sa.String(length=300), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("travelers", "id_photo_object_key")
    op.drop_column("trips", "requires_permit")
