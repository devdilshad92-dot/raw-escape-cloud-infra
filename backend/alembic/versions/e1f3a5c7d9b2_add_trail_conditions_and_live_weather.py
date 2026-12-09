"""add trail conditions, base-camp coordinates and live weather settings

Revision ID: e1f3a5c7d9b2
Revises: d9e1a3c5b78a
Create Date: 2026-12-10 19:00:00.000000
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e1f3a5c7d9b2"
down_revision: str | Sequence[str] | None = "d9e1a3c5b78a"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Frozen defaults written into existing settings so the card text lives in the database.
_DEFAULT_LIVE_WEATHER = {
    "enabled": True,
    "heading": "Trail Conditions & Mountain Weather",
    "current_label": "Now at base camp",
    "forecast_label": "5-day forecast",
    "trail_label": "Trail status",
    "unavailable_message": "Live weather is unavailable right now. Message us for the latest "
    "conditions.",
    "condition_labels": {
        "CLEAR": "Clear trail",
        "SNOW_COVERED": "Snow on the trail",
        "MONSOON_LUSH": "Monsoon green",
        "PERMIT_LIMITED": "Limited permits",
    },
}


def upgrade() -> None:
    op.add_column("trips", sa.Column("latitude", sa.Float(), nullable=True))
    op.add_column("trips", sa.Column("longitude", sa.Float(), nullable=True))
    op.add_column("trips", sa.Column("trail_condition", sa.String(length=20), nullable=True))
    op.add_column("trips", sa.Column("trail_status_note", sa.String(length=200), nullable=True))
    op.create_check_constraint(
        "weather_location_pair",
        "trips",
        "(latitude IS NULL AND longitude IS NULL)"
        " OR (latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180)",
    )
    op.create_check_constraint(
        "valid_trail_condition",
        "trips",
        "trail_condition IS NULL OR trail_condition IN"
        " ('CLEAR', 'SNOW_COVERED', 'MONSOON_LUSH', 'PERMIT_LIMITED')",
    )
    op.add_column("site_settings", sa.Column("live_weather", sa.JSON(), nullable=True))
    op.execute(
        sa.text("UPDATE site_settings SET live_weather = CAST(:cfg AS JSON)").bindparams(
            cfg=json.dumps(_DEFAULT_LIVE_WEATHER)
        )
    )


def downgrade() -> None:
    op.drop_column("site_settings", "live_weather")
    op.drop_constraint("valid_trail_condition", "trips", type_="check")
    op.drop_constraint("weather_location_pair", "trips", type_="check")
    op.drop_column("trips", "trail_status_note")
    op.drop_column("trips", "trail_condition")
    op.drop_column("trips", "longitude")
    op.drop_column("trips", "latitude")
