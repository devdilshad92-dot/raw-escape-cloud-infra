"""add trip and batch vibe badges and the trek comparison settings

Revision ID: b7c9e1a3f568
Revises: a6b8d0f2e457
Create Date: 2026-12-10 14:00:00.000000
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b7c9e1a3f568"
down_revision: str | Sequence[str] | None = "a6b8d0f2e457"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Frozen defaults written into existing settings so the labels live in the database.
_DEFAULT_TREK_COMPARISON = {
    "enabled": True,
    "compare_label": "Compare",
    "open_label": "Compare treks",
    "max_trips": 3,
    "fields": [
        {"key": "price", "label": "Price from"},
        {"key": "duration", "label": "Duration"},
        {"key": "difficulty", "label": "Difficulty"},
        {"key": "max_altitude", "label": "Max altitude"},
        {"key": "region", "label": "Region"},
        {"key": "next_departure", "label": "Next departure"},
        {"key": "vibe_badges", "label": "Vibe"},
    ],
}


def upgrade() -> None:
    for table in ("trips", "batches"):
        op.add_column(
            table,
            sa.Column("vibe_badges", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
        )
        op.alter_column(table, "vibe_badges", server_default=None)
    op.add_column("site_settings", sa.Column("trek_comparison", sa.JSON(), nullable=True))
    op.execute(
        sa.text("UPDATE site_settings SET trek_comparison = CAST(:cfg AS JSON)").bindparams(
            cfg=json.dumps(_DEFAULT_TREK_COMPARISON)
        )
    )


def downgrade() -> None:
    op.drop_column("site_settings", "trek_comparison")
    op.drop_column("batches", "vibe_badges")
    op.drop_column("trips", "vibe_badges")
