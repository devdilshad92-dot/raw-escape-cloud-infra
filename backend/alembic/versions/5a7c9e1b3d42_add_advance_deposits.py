"""add batch advance deposits and booking payment split

Revision ID: 5a7c9e1b3d42
Revises: 4e8a2c6d1f37
Create Date: 2026-12-09 09:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "5a7c9e1b3d42"
down_revision: str | Sequence[str] | None = "4e8a2c6d1f37"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("batches", sa.Column("advance_amount_inr", sa.Integer(), nullable=True))
    op.create_check_constraint(
        op.f("ck_batches_advance_below_price"),
        "batches",
        "advance_amount_inr IS NULL OR (advance_amount_inr > 0 AND advance_amount_inr < price_inr)",
    )

    # Existing bookings were all full payments: upfront = total, nothing outstanding.
    op.add_column(
        "bookings",
        sa.Column("payment_option", sa.String(length=10), nullable=False, server_default="FULL"),
    )
    op.alter_column("bookings", "payment_option", server_default=None)
    op.add_column("bookings", sa.Column("upfront_amount_inr", sa.Integer(), nullable=True))
    op.execute("UPDATE bookings SET upfront_amount_inr = total_amount_inr")
    op.alter_column("bookings", "upfront_amount_inr", nullable=False)
    op.add_column(
        "bookings",
        sa.Column("balance_due_inr", sa.Integer(), nullable=False, server_default="0"),
    )
    op.alter_column("bookings", "balance_due_inr", server_default=None)
    op.add_column(
        "bookings", sa.Column("balance_paid_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.create_check_constraint(
        op.f("ck_bookings_valid_payment_option"),
        "bookings",
        "payment_option IN ('FULL', 'ADVANCE')",
    )
    op.create_check_constraint(
        op.f("ck_bookings_payment_split_within_total"),
        "bookings",
        "upfront_amount_inr >= 0 AND balance_due_inr >= 0"
        " AND upfront_amount_inr + balance_due_inr <= total_amount_inr",
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_bookings_payment_split_within_total"), "bookings", type_="check")
    op.drop_constraint(op.f("ck_bookings_valid_payment_option"), "bookings", type_="check")
    op.drop_column("bookings", "balance_paid_at")
    op.drop_column("bookings", "balance_due_inr")
    op.drop_column("bookings", "upfront_amount_inr")
    op.drop_column("bookings", "payment_option")
    op.drop_constraint(op.f("ck_batches_advance_below_price"), "batches", type_="check")
    op.drop_column("batches", "advance_amount_inr")
