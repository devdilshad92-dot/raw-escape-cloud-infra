"""add the CMS-managed header navigation config to site settings

Revision ID: e4f6a8b0c235
Revises: d3e5f7a9b124
Create Date: 2026-12-10 09:00:00.000000
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e4f6a8b0c235"
down_revision: str | Sequence[str] | None = "d3e5f7a9b124"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Frozen copy of the menu the site shipped with, so existing installs keep it as data.
_DEFAULT_NAVIGATION = {
    "links": [
        {"key": "home", "label": "Home", "show_on_desktop": False, "show_on_mobile": True},
        {"key": "upcoming_treks", "label": "Upcoming Treks", "show_on_desktop": False,
         "show_on_mobile": True},
        {"key": "destinations", "label": "Destinations", "show_on_desktop": True,
         "show_on_mobile": True},
        {"key": "beginner_guide", "label": "New to Trekking", "show_on_desktop": False,
         "show_on_mobile": True},
        {"key": "traveller_stories", "label": "Traveller Stories", "show_on_desktop": False,
         "show_on_mobile": True},
        {"key": "faqs", "label": "FAQs", "show_on_desktop": False, "show_on_mobile": True},
        {"key": "verify_certificate", "label": "Verify Certificate", "show_on_desktop": False,
         "show_on_mobile": True},
    ],
    "desktop_cta": {"enabled": True, "label": "Explore Treks"},
    "whatsapp_cta": {"enabled": True, "label": "Chat on WhatsApp"},
}


def upgrade() -> None:
    op.add_column("site_settings", sa.Column("navigation", sa.JSON(), nullable=True))
    op.execute(
        sa.text("UPDATE site_settings SET navigation = CAST(:nav AS JSON)").bindparams(
            nav=json.dumps(_DEFAULT_NAVIGATION)
        )
    )


def downgrade() -> None:
    op.drop_column("site_settings", "navigation")
