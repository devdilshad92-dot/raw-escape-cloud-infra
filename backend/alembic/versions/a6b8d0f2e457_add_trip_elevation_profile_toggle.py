"""add the trip Elevation & Distance Profile toggle

Itinerary days gain optional altitudeFt / distanceKm keys inside the existing JSON column,
so only the per-trip toggle needs a column.

Revision ID: a6b8d0f2e457
Revises: f5a7c9e1d346
Create Date: 2026-12-10 12:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a6b8d0f2e457"
down_revision: str | Sequence[str] | None = "f5a7c9e1d346"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "trips",
        sa.Column(
            "show_elevation_profile",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )


def downgrade() -> None:
    op.drop_column("trips", "show_elevation_profile")
