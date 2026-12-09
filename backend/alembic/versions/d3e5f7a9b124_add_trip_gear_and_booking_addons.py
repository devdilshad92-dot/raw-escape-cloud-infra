"""add the trip gear rate card and booking gear add-ons

Revision ID: d3e5f7a9b124
Revises: c2d4e6f8a013
Create Date: 2026-12-09 23:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d3e5f7a9b124"
down_revision: str | Sequence[str] | None = "c2d4e6f8a013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD_TOTAL = "total_amount_inr = subtotal_inr - group_discount_inr - promo_discount_inr"


def upgrade() -> None:
    op.add_column(
        "trips",
        sa.Column("gear_items", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
    )
    op.alter_column("trips", "gear_items", server_default=None)
    op.add_column(
        "bookings",
        sa.Column("gear_addons", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
    )
    op.alter_column("bookings", "gear_addons", server_default=None)
    op.add_column(
        "bookings",
        sa.Column("addons_total_inr", sa.Integer(), nullable=False, server_default="0"),
    )
    op.alter_column("bookings", "addons_total_inr", server_default=None)
    op.create_check_constraint(
        op.f("ck_bookings_non_negative_addons_total"), "bookings", "addons_total_inr >= 0"
    )
    op.drop_constraint(op.f("ck_bookings_total_matches_breakdown"), "bookings", type_="check")
    op.create_check_constraint(
        op.f("ck_bookings_total_matches_breakdown"),
        "bookings",
        f"{_OLD_TOTAL} + addons_total_inr",
    )


def downgrade() -> None:
    # Totals that include add-ons would violate the old constraint; refuse if any exist.
    op.execute(
        "DO $$ BEGIN IF EXISTS (SELECT 1 FROM bookings WHERE addons_total_inr <> 0) THEN "
        "RAISE EXCEPTION 'Bookings with gear add-ons exist; downgrade would break totals.'; "
        "END IF; END $$"
    )
    op.drop_constraint(op.f("ck_bookings_total_matches_breakdown"), "bookings", type_="check")
    op.create_check_constraint(op.f("ck_bookings_total_matches_breakdown"), "bookings", _OLD_TOTAL)
    op.drop_constraint(op.f("ck_bookings_non_negative_addons_total"), "bookings", type_="check")
    op.drop_column("bookings", "addons_total_inr")
    op.drop_column("bookings", "gear_addons")
    op.drop_column("trips", "gear_items")
