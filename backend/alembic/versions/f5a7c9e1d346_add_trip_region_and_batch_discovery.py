"""add trip regions and the homepage batch discovery settings

Revision ID: f5a7c9e1d346
Revises: e4f6a8b0c235
Create Date: 2026-12-10 10:00:00.000000
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "f5a7c9e1d346"
down_revision: str | Sequence[str] | None = "e4f6a8b0c235"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Frozen defaults written into existing settings so the labels live in the database.
_DEFAULT_BATCH_DISCOVERY = {
    "show_month_filter": True,
    "show_region_filter": True,
    "show_difficulty_filter": True,
    "show_category_pills": True,
    "show_freshness_badge": True,
    "month_filter_label": "Month",
    "region_filter_label": "Region",
    "difficulty_filter_label": "Difficulty",
    "any_option_label": "Any",
    "freshness_label": "Batches updated",
    "date_pill_limit": 3,
    "primary_cta_label": "View Dates & Book",
    "whatsapp_cta_enabled": True,
    "whatsapp_cta_label": "WhatsApp",
}


def upgrade() -> None:
    op.add_column("trips", sa.Column("region", sa.String(length=80), nullable=True))
    op.add_column("site_settings", sa.Column("batch_discovery", sa.JSON(), nullable=True))
    op.execute(
        sa.text("UPDATE site_settings SET batch_discovery = CAST(:cfg AS JSON)").bindparams(
            cfg=json.dumps(_DEFAULT_BATCH_DISCOVERY)
        )
    )


def downgrade() -> None:
    op.drop_column("site_settings", "batch_discovery")
    op.drop_column("trips", "region")
