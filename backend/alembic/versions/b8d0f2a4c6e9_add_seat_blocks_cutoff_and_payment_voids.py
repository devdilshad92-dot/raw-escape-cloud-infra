"""Add held-back seats, booking cutoff and vendor payment cancellation

Revision ID: b8d0f2a4c6e9
Revises: a7c9e1f3b5d8
Create Date: 2026-12-19

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "b8d0f2a4c6e9"
down_revision: str | None = "a7c9e1f3b5d8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_CAPACITY = "ck_batches_seats_within_capacity"


def upgrade() -> None:
    op.add_column(
        "batches", sa.Column("blocked_seats", sa.Integer(), server_default="0", nullable=False)
    )
    op.add_column("batches", sa.Column("blocked_seats_note", sa.String(160), nullable=True))
    op.add_column(
        "batches", sa.Column("booking_closes_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.create_check_constraint(
        op.f("ck_batches_non_negative_blocked_seats"), "batches", "blocked_seats >= 0"
    )
    op.drop_constraint(op.f(_CAPACITY), "batches", type_="check")
    op.create_check_constraint(
        op.f(_CAPACITY),
        "batches",
        "booked_seats + reserved_seats + blocked_seats <= total_seats",
    )

    op.add_column(
        "vendor_payments", sa.Column("voided_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column("vendor_payments", sa.Column("voided_by_admin_id", sa.Uuid(), nullable=True))
    op.add_column("vendor_payments", sa.Column("void_reason", sa.String(300), nullable=True))
    op.create_foreign_key(
        op.f("fk_vendor_payments_voided_by_admin_id_admin_users"),
        "vendor_payments",
        "admin_users",
        ["voided_by_admin_id"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    # The old code counts every payment row, so a cancelled payment must not come back as paid.
    op.execute("DELETE FROM vendor_payments WHERE voided_at IS NOT NULL")
    op.drop_constraint(
        op.f("fk_vendor_payments_voided_by_admin_id_admin_users"),
        "vendor_payments",
        type_="foreignkey",
    )
    op.drop_column("vendor_payments", "void_reason")
    op.drop_column("vendor_payments", "voided_by_admin_id")
    op.drop_column("vendor_payments", "voided_at")

    op.drop_constraint(op.f(_CAPACITY), "batches", type_="check")
    op.create_check_constraint(
        op.f(_CAPACITY), "batches", "booked_seats + reserved_seats <= total_seats"
    )
    op.drop_constraint(op.f("ck_batches_non_negative_blocked_seats"), "batches", type_="check")
    op.drop_column("batches", "booking_closes_at")
    op.drop_column("batches", "blocked_seats_note")
    op.drop_column("batches", "blocked_seats")
