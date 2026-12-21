"""Add booking_shares pay token columns and payments.share_id FK.

Revision ID: c0f2a4b6d8e1
Revises: b9e1f2a3c4d5
Create Date: 2026-12-21
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "c0f2a4b6d8e1"
down_revision: str | None = "b9e1f2a3c4d5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "booking_shares",
        sa.Column("pay_token_hash", sa.String(length=64), nullable=True),
    )
    op.add_column(
        "booking_shares",
        sa.Column("pay_token_expires_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_unique_constraint(
        op.f("uq_booking_shares_pay_token_hash"),
        "booking_shares",
        ["pay_token_hash"],
    )

    op.add_column(
        "payments",
        sa.Column("share_id", sa.Uuid(as_uuid=True), nullable=True),
    )
    op.create_foreign_key(
        op.f("fk_payments_share_id_booking_shares"),
        "payments",
        "booking_shares",
        ["share_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        op.f("ix_payments_share_id"),
        "payments",
        ["share_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_payments_share_id"), table_name="payments")
    op.drop_constraint(
        op.f("fk_payments_share_id_booking_shares"),
        "payments",
        type_="foreignkey",
    )
    op.drop_column("payments", "share_id")

    op.drop_constraint(
        op.f("uq_booking_shares_pay_token_hash"),
        "booking_shares",
        type_="unique",
    )
    op.drop_column("booking_shares", "pay_token_expires_at")
    op.drop_column("booking_shares", "pay_token_hash")
