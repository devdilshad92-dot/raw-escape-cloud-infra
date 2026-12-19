"""Add refund request key, offline method and keep-seats flag.

Revision ID: c4e6a8b0d2f4
Revises: b2d4f6a8c0e2
Create Date: 2026-12-19 22:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c4e6a8b0d2f4"
down_revision: str | None = "b2d4f6a8c0e2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("refunds", sa.Column("method", sa.String(length=20), nullable=True))
    op.add_column("refunds", sa.Column("idempotency_key", sa.String(length=64), nullable=True))
    op.add_column(
        "refunds",
        sa.Column("keep_seats", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.create_check_constraint(
        op.f("ck_refunds_valid_refund_method"),
        "refunds",
        "method IS NULL OR method IN ('CASH', 'UPI', 'BANK_TRANSFER')",
    )
    op.create_unique_constraint(
        "uq_refunds_booking_key", "refunds", ["booking_id", "idempotency_key"]
    )


def downgrade() -> None:
    op.drop_constraint("uq_refunds_booking_key", "refunds", type_="unique")
    op.drop_constraint(op.f("ck_refunds_valid_refund_method"), "refunds", type_="check")
    op.drop_column("refunds", "keep_seats")
    op.drop_column("refunds", "idempotency_key")
    op.drop_column("refunds", "method")
