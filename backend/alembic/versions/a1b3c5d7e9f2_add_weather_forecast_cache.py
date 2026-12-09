"""add shared weather forecast cache

Revision ID: a1b3c5d7e9f2
Revises: f8a0b2c4d6e9
Create Date: 2026-12-10 10:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a1b3c5d7e9f2"
down_revision: str | Sequence[str] | None = "f8a0b2c4d6e9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "weather_forecast_cache",
        sa.Column("latitude", sa.Numeric(precision=6, scale=2), nullable=False),
        sa.Column("longitude", sa.Numeric(precision=6, scale=2), nullable=False),
        sa.Column("current", sa.JSON(), nullable=True),
        sa.Column("daily", sa.JSON(), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("latitude", "longitude", name=op.f("pk_weather_forecast_cache")),
    )


def downgrade() -> None:
    op.drop_table("weather_forecast_cache")
