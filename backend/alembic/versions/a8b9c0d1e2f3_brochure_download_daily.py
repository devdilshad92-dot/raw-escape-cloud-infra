"""brochure download daily analytics table

Revision ID: a8b9c0d1e2f3
Revises: e5f6a7b8c9d0
Create Date: 2026-12-21
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "a8b9c0d1e2f3"
down_revision: str | None = "e5f6a7b8c9d0"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "brochure_download_daily",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("trip_id", sa.Uuid(), nullable=False),
        sa.Column("edition", sa.String(length=30), nullable=False),
        sa.Column("source", sa.String(length=16), nullable=False),
        sa.Column("download_count", sa.Integer(), server_default="0", nullable=False),
        sa.ForeignKeyConstraint(
            ["trip_id"],
            ["trips.id"],
            name=op.f("fk_brochure_download_daily_trip_id_trips"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_brochure_download_daily")),
        sa.UniqueConstraint(
            "day",
            "trip_id",
            "edition",
            "source",
            name=op.f("uq_brochure_download_daily_day_trip_edition_source"),
        ),
    )
    op.create_index(
        op.f("ix_brochure_download_daily_day"),
        "brochure_download_daily",
        ["day"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_brochure_download_daily_day"), table_name="brochure_download_daily")
    op.drop_table("brochure_download_daily")
