"""add the booking-pass departure hub settings

Revision ID: a3b5c7e9f1d4
Revises: f2a4b6d8e0c3
Create Date: 2026-12-10 21:00:00.000000
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a3b5c7e9f1d4"
down_revision: str | Sequence[str] | None = "f2a4b6d8e0c3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Frozen defaults written into existing settings so the hub text lives in the database.
_DEFAULT_DEPARTURE_HUB = {
    "enabled": True,
    "countdown_heading": "Countdown to departure",
    "departed_message": "Your trek has begun. Have a great climb!",
    "readiness_heading": "Your trek readiness",
    "payment_step_label": "Payment complete",
    "contacts_step_label": "Emergency contacts added",
    "packing_step_label": "Packing list ticked off",
    "calendar_heading": "Add to your calendar",
    "google_calendar_label": "Google Calendar",
    "ics_label": "Download calendar invite",
    "contacts_heading": "Emergency contacts",
    "contacts_intro": "Add someone we can call for each traveller. Only our trek team sees these.",
    "contacts_save_label": "Save contacts",
    "contacts_saved_message": "Emergency contacts saved.",
}


def upgrade() -> None:
    op.add_column("site_settings", sa.Column("departure_hub", sa.JSON(), nullable=True))
    op.execute(
        sa.text("UPDATE site_settings SET departure_hub = CAST(:cfg AS JSON)").bindparams(
            cfg=json.dumps(_DEFAULT_DEPARTURE_HUB)
        )
    )


def downgrade() -> None:
    op.drop_column("site_settings", "departure_hub")
