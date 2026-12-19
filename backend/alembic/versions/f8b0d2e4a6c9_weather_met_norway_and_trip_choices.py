"""Rebuild weather cache for MET Norway and add trip weather-place and choice columns.

Revision ID: f8b0d2e4a6c9
Revises: e7a9c1d3f5b8
Create Date: 2026-12-19 19:15:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "f8b0d2e4a6c9"
down_revision: str | None = "e7a9c1d3f5b8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.drop_table("weather_forecast_cache")
    op.create_table(
        "weather_forecast_cache",
        sa.Column("cache_key", sa.String(length=80), nullable=False),
        sa.Column("current", sa.JSON(), nullable=True),
        sa.Column("daily", sa.JSON(), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("source_updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_modified", sa.String(length=64), nullable=True),
        sa.PrimaryKeyConstraint("cache_key", name=op.f("pk_weather_forecast_cache")),
    )

    op.add_column("trips", sa.Column("weather_location_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        op.f("fk_trips_weather_location_id_locations"),
        "trips",
        "locations",
        ["weather_location_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_index(op.f("ix_trips_weather_location_id"), "trips", ["weather_location_id"])
    op.add_column(
        "trips",
        sa.Column("weather_location_label", sa.String(length=120), nullable=True),
    )
    op.add_column(
        "trips",
        sa.Column("diet_options", sa.JSON(), server_default=sa.text("'[]'"), nullable=False),
    )
    op.add_column(
        "trips",
        sa.Column("best_seasons", sa.JSON(), server_default=sa.text("'[]'"), nullable=False),
    )


def downgrade() -> None:
    op.drop_column("trips", "best_seasons")
    op.drop_column("trips", "diet_options")
    op.drop_column("trips", "weather_location_label")
    op.drop_index(op.f("ix_trips_weather_location_id"), table_name="trips")
    op.drop_constraint(op.f("fk_trips_weather_location_id_locations"), "trips", type_="foreignkey")
    op.drop_column("trips", "weather_location_id")

    op.drop_table("weather_forecast_cache")
    op.create_table(
        "weather_forecast_cache",
        sa.Column("latitude", sa.Numeric(precision=6, scale=2, asdecimal=False), nullable=False),
        sa.Column("longitude", sa.Numeric(precision=6, scale=2, asdecimal=False), nullable=False),
        sa.Column("current", sa.JSON(), nullable=True),
        sa.Column("daily", sa.JSON(), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("latitude", "longitude", name=op.f("pk_weather_forecast_cache")),
    )
