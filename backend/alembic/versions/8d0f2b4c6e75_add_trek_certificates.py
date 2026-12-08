"""add trek completion certificates and trip max altitude

Revision ID: 8d0f2b4c6e75
Revises: 7c9e1a3b5d64
Create Date: 2026-12-09 13:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "8d0f2b4c6e75"
down_revision: str | Sequence[str] | None = "7c9e1a3b5d64"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("trips", sa.Column("max_altitude_m", sa.Integer(), nullable=True))
    op.create_check_constraint(
        op.f("ck_trips_max_altitude_range"),
        "trips",
        "max_altitude_m IS NULL OR max_altitude_m BETWEEN 1 AND 9000",
    )
    op.create_table(
        "trek_certificates",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("code", sa.String(length=20), nullable=False),
        sa.Column("booking_id", sa.Uuid(), nullable=False),
        sa.Column("traveler_id", sa.Uuid(), nullable=True),
        sa.Column("traveler_name", sa.String(length=150), nullable=False),
        sa.Column("trip_title", sa.String(length=200), nullable=False),
        sa.Column("batch_code", sa.String(length=60), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=False),
        sa.Column("duration_label", sa.String(length=60), nullable=False),
        sa.Column("max_altitude_m", sa.Integer(), nullable=True),
        sa.Column(
            "issued_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["booking_id"],
            ["bookings.id"],
            name=op.f("fk_trek_certificates_booking_id_bookings"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["traveler_id"],
            ["travelers.id"],
            name=op.f("fk_trek_certificates_traveler_id_travelers"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_trek_certificates")),
    )
    op.create_index(
        op.f("ix_trek_certificates_booking_id"), "trek_certificates", ["booking_id"], unique=False
    )
    op.create_index(op.f("ix_trek_certificates_code"), "trek_certificates", ["code"], unique=True)


def downgrade() -> None:
    op.drop_index(op.f("ix_trek_certificates_code"), table_name="trek_certificates")
    op.drop_index(op.f("ix_trek_certificates_booking_id"), table_name="trek_certificates")
    op.drop_table("trek_certificates")
    op.drop_constraint(op.f("ck_trips_max_altitude_range"), "trips", type_="check")
    op.drop_column("trips", "max_altitude_m")
