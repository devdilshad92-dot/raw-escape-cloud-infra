"""add traveler position column

Revision ID: d5f7a9b1c3e5
Revises: c4e6f8a0b2d5
Create Date: 2026-12-19 04:40:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d5f7a9b1c3e5"
down_revision: str | None = "c4e6f8a0b2d5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "travelers",
        sa.Column("position", sa.Integer(), server_default="0", nullable=False),
    )
    # Backfill per booking: a traveller matching the booking's lead_name first,
    # then created_at, then id.
    op.execute(
        """
        WITH ranked AS (
            SELECT
                t.id,
                ROW_NUMBER() OVER (
                    PARTITION BY t.booking_id
                    ORDER BY
                        CASE
                            WHEN LOWER(BTRIM(t.full_name)) = LOWER(BTRIM(b.lead_name)) THEN 0
                            ELSE 1
                        END,
                        t.created_at,
                        t.id
                ) - 1 AS pos
            FROM travelers t
            JOIN bookings b ON b.id = t.booking_id
        )
        UPDATE travelers
        SET position = ranked.pos
        FROM ranked
        WHERE travelers.id = ranked.id
        """
    )


def downgrade() -> None:
    op.drop_column("travelers", "position")
