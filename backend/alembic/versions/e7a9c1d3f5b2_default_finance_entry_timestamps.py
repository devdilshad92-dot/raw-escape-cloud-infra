"""give finance_entries timestamps a now() server default

The ledger migration created created_at/updated_at as NOT NULL without the server default
the model expects, so every insert on PostgreSQL failed.

Revision ID: e7a9c1d3f5b2
Revises: d5f7a9b1c3e8
Create Date: 2026-12-11 16:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "e7a9c1d3f5b2"
down_revision: str | Sequence[str] | None = "d5f7a9b1c3e8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    for column in ("created_at", "updated_at"):
        op.alter_column("finance_entries", column, server_default=sa.func.now())


def downgrade() -> None:
    for column in ("created_at", "updated_at"):
        op.alter_column("finance_entries", column, server_default=None)
