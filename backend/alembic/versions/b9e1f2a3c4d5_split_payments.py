"""Add booking_shares, payment_allocations, and payment payer/idempotency columns.

Revision ID: b9e1f2a3c4d5
Revises: a8d4f0b6c2e5
Create Date: 2026-12-21
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "b9e1f2a3c4d5"
down_revision: str | None = "a8d4f0b6c2e5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "booking_shares",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("booking_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("traveler_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("label", sa.String(length=150), nullable=False),
        sa.Column("seat_number", sa.Integer(), nullable=False),
        sa.Column("amount_inr", sa.Integer(), nullable=False),
        sa.Column("paid_inr", sa.Integer(), server_default="0", nullable=False),
        sa.Column("status", sa.String(length=12), server_default="ACTIVE", nullable=False),
        sa.Column("split_round", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "amount_inr >= 0", name=op.f("ck_booking_shares_non_negative_amount_inr")
        ),
        sa.CheckConstraint("paid_inr >= 0", name=op.f("ck_booking_shares_non_negative_paid_inr")),
        sa.CheckConstraint(
            "paid_inr <= amount_inr", name=op.f("ck_booking_shares_paid_within_amount_inr")
        ),
        sa.CheckConstraint(
            "status IN ('ACTIVE','CLOSED')", name=op.f("ck_booking_shares_valid_status")
        ),
        sa.ForeignKeyConstraint(
            ["booking_id"],
            ["bookings.id"],
            name=op.f("fk_booking_shares_booking_id_bookings"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["traveler_id"],
            ["travelers.id"],
            name=op.f("fk_booking_shares_traveler_id_travelers"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_booking_shares")),
        sa.UniqueConstraint(
            "booking_id",
            "split_round",
            "seat_number",
            name=op.f("uq_booking_shares_booking_round_seat"),
        ),
    )
    op.create_index(
        op.f("ix_booking_shares_booking_id"),
        "booking_shares",
        ["booking_id"],
        unique=False,
    )

    op.create_table(
        "payment_allocations",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("payment_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("share_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("amount_inr", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "amount_inr > 0", name=op.f("ck_payment_allocations_positive_amount_inr")
        ),
        sa.ForeignKeyConstraint(
            ["payment_id"],
            ["payments.id"],
            name=op.f("fk_payment_allocations_payment_id_payments"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["share_id"],
            ["booking_shares.id"],
            name=op.f("fk_payment_allocations_share_id_booking_shares"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_payment_allocations")),
        sa.UniqueConstraint(
            "payment_id",
            "share_id",
            name=op.f("uq_payment_allocations_payment_share"),
        ),
    )
    op.create_index(
        op.f("ix_payment_allocations_payment_id"),
        "payment_allocations",
        ["payment_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_payment_allocations_share_id"),
        "payment_allocations",
        ["share_id"],
        unique=False,
    )

    op.add_column("payments", sa.Column("payer_label", sa.String(length=150), nullable=True))
    op.add_column("payments", sa.Column("idempotency_key", sa.String(length=64), nullable=True))
    op.add_column(
        "payments", sa.Column("idempotency_fingerprint", sa.String(length=64), nullable=True)
    )
    op.create_index(
        op.f("ix_payments_booking_idempotency_key"),
        "payments",
        ["booking_id", "idempotency_key"],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_payments_booking_idempotency_key"), table_name="payments")
    op.drop_column("payments", "idempotency_fingerprint")
    op.drop_column("payments", "idempotency_key")
    op.drop_column("payments", "payer_label")

    op.drop_index(op.f("ix_payment_allocations_share_id"), table_name="payment_allocations")
    op.drop_index(op.f("ix_payment_allocations_payment_id"), table_name="payment_allocations")
    op.drop_table("payment_allocations")

    op.drop_index(op.f("ix_booking_shares_booking_id"), table_name="booking_shares")
    op.drop_table("booking_shares")
