"""add the cost splitter settings

Revision ID: f2a4b6d8e0c3
Revises: e1f3a5c7d9b2
Create Date: 2026-12-10 20:00:00.000000
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "f2a4b6d8e0c3"
down_revision: str | Sequence[str] | None = "e1f3a5c7d9b2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Frozen defaults written into existing settings so the drawer text lives in the database.
_DEFAULT_COST_SPLITTER = {
    "enabled": True,
    "open_label": "Split Cost with Friends",
    "heading": "Split the cost with friends",
    "intro": "Pick your group size, package and gear to see what each person pays, then share "
    "the plan with your group.",
    "per_person_label": "Each person pays",
    "copy_label": "Copy quote link",
    "copied_message": "Link copied. Paste it in your group chat.",
    "whatsapp_label": "Share on WhatsApp",
    "share_intro": "Here's our trek plan:",
    "book_label": "Book for the group",
    "note": "Live prices from our booking system. Seats are only held once you book.",
}


def upgrade() -> None:
    op.add_column("site_settings", sa.Column("cost_splitter", sa.JSON(), nullable=True))
    op.execute(
        sa.text("UPDATE site_settings SET cost_splitter = CAST(:cfg AS JSON)").bindparams(
            cfg=json.dumps(_DEFAULT_COST_SPLITTER)
        )
    )


def downgrade() -> None:
    op.drop_column("site_settings", "cost_splitter")
