"""Add booking payment milestones and the schedule revision.

Revision ID: b5c7d9e1f3a4
Revises: a4b6c8d0e2f3
Create Date: 2026-12-21
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "b5c7d9e1f3a4"
down_revision: str | Sequence[str] | None = "a4b6c8d0e2f3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "booking_payment_milestones",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("booking_id", sa.Uuid(), nullable=False),
        sa.Column("sequence", sa.Integer(), nullable=False),
        sa.Column("label", sa.String(length=80), nullable=False),
        sa.Column("due_on", sa.Date(), nullable=False),
        sa.Column("amount_inr", sa.Integer(), nullable=False),
        sa.Column("created_by_admin_id", sa.Uuid(), nullable=True),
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
            "amount_inr > 0", name=op.f("ck_booking_payment_milestones_positive_milestone_amount")
        ),
        sa.CheckConstraint(
            "sequence >= 1", name=op.f("ck_booking_payment_milestones_positive_milestone_sequence")
        ),
        sa.ForeignKeyConstraint(
            ["booking_id"],
            ["bookings.id"],
            name=op.f("fk_booking_payment_milestones_booking_id_bookings"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["created_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_booking_payment_milestones_created_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_booking_payment_milestones")),
        sa.UniqueConstraint("booking_id", "sequence", name="uq_booking_milestone_sequence"),
    )
    op.create_index(
        op.f("ix_booking_payment_milestones_booking_id"),
        "booking_payment_milestones",
        ["booking_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_booking_payment_milestones_due_on"),
        "booking_payment_milestones",
        ["due_on"],
        unique=False,
    )
    op.add_column(
        "bookings",
        sa.Column("payment_schedule_revision", sa.Integer(), server_default="0", nullable=False),
    )
    op.add_column("bookings", sa.Column("payment_schedule_batch_id", sa.Uuid(), nullable=True))


def downgrade() -> None:
    op.drop_column("bookings", "payment_schedule_batch_id")
    op.drop_column("bookings", "payment_schedule_revision")
    op.drop_index(
        op.f("ix_booking_payment_milestones_due_on"), table_name="booking_payment_milestones"
    )
    op.drop_index(
        op.f("ix_booking_payment_milestones_booking_id"), table_name="booking_payment_milestones"
    )
    op.drop_table("booking_payment_milestones")
