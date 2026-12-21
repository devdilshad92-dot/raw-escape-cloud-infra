"""Add quotation_id on bookings and complimentary_seats on bookings and quotations.

Revision ID: f7c3e9a5b1d4
Revises: e6b2d8f4a0c3
Create Date: 2026-12-21
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "f7c3e9a5b1d4"
down_revision: str | None = "e6b2d8f4a0c3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("bookings", sa.Column("quotation_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        op.f("fk_bookings_quotation_id_quotations"),
        "bookings",
        "quotations",
        ["quotation_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        "uq_bookings_quotation_id",
        "bookings",
        ["quotation_id"],
        unique=True,
    )
    op.add_column(
        "bookings",
        sa.Column("complimentary_seats", sa.Integer(), nullable=False, server_default="0"),
    )
    op.create_check_constraint(
        op.f("ck_bookings_complimentary_seats"),
        "bookings",
        "complimentary_seats >= 0 AND complimentary_seats < seat_count",
    )

    op.add_column(
        "quotations",
        sa.Column("complimentary_seats", sa.Integer(), nullable=False, server_default="0"),
    )
    op.create_check_constraint(
        op.f("ck_quotations_complimentary_seats"),
        "quotations",
        "complimentary_seats >= 0 AND complimentary_seats < seat_count",
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_quotations_complimentary_seats"), "quotations", type_="check")
    op.drop_column("quotations", "complimentary_seats")

    op.drop_constraint(op.f("ck_bookings_complimentary_seats"), "bookings", type_="check")
    op.drop_column("bookings", "complimentary_seats")
    op.drop_index("uq_bookings_quotation_id", table_name="bookings")
    op.drop_constraint(op.f("fk_bookings_quotation_id_quotations"), "bookings", type_="foreignkey")
    op.drop_column("bookings", "quotation_id")
