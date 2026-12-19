"""Add travel credit, part-group moves, gear handover and policy acceptance.

Revision ID: b0d2f4a6c8e1
Revises: a9c1e3f5b7d0
Create Date: 2026-12-19 19:56:36.635430
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b0d2f4a6c8e1"
down_revision: str | Sequence[str] | None = "a9c1e3f5b7d0"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "booking_transfers",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("booking_id", sa.Uuid(), nullable=False),
        sa.Column("new_booking_id", sa.Uuid(), nullable=True),
        sa.Column("from_batch_id", sa.Uuid(), nullable=False),
        sa.Column("to_batch_id", sa.Uuid(), nullable=False),
        sa.Column("seats", sa.Integer(), nullable=False),
        sa.Column("old_fare_inr", sa.Integer(), nullable=False),
        sa.Column("new_fare_inr", sa.Integer(), nullable=False),
        sa.Column("moved_paise", sa.Integer(), nullable=False),
        sa.Column("returned_paise", sa.Integer(), nullable=False),
        sa.Column("reason", sa.String(length=255), nullable=False),
        sa.Column("idempotency_key", sa.String(length=64), nullable=False),
        sa.Column("created_by_admin_id", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "moved_paise >= 0 AND returned_paise >= 0 AND returned_paise <= moved_paise",
            name=op.f("ck_booking_transfers_valid_moved_money"),
        ),
        sa.CheckConstraint("seats > 0", name=op.f("ck_booking_transfers_positive_moved_seats")),
        sa.ForeignKeyConstraint(
            ["booking_id"],
            ["bookings.id"],
            name=op.f("fk_booking_transfers_booking_id_bookings"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["created_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_booking_transfers_created_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["from_batch_id"],
            ["batches.id"],
            name=op.f("fk_booking_transfers_from_batch_id_batches"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["new_booking_id"],
            ["bookings.id"],
            name=op.f("fk_booking_transfers_new_booking_id_bookings"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["to_batch_id"],
            ["batches.id"],
            name=op.f("fk_booking_transfers_to_batch_id_batches"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_booking_transfers")),
        sa.UniqueConstraint("booking_id", "idempotency_key", name="uq_booking_transfers_key"),
    )
    op.create_index(
        op.f("ix_booking_transfers_booking_id"), "booking_transfers", ["booking_id"], unique=False
    )
    op.create_index(
        op.f("ix_booking_transfers_new_booking_id"),
        "booking_transfers",
        ["new_booking_id"],
        unique=False,
    )
    op.create_table(
        "gear_fulfilments",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("booking_id", sa.Uuid(), nullable=False),
        sa.Column("item_id", sa.String(length=40), nullable=False),
        sa.Column("mode", sa.String(length=8), nullable=False),
        sa.Column("status", sa.String(length=12), nullable=False),
        sa.Column("updated_by_admin_id", sa.Uuid(), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "status IN ('NOT_ISSUED', 'ISSUED', 'RETURNED', 'DELIVERED')",
            name=op.f("ck_gear_fulfilments_valid_gear_status"),
        ),
        sa.ForeignKeyConstraint(
            ["booking_id"],
            ["bookings.id"],
            name=op.f("fk_gear_fulfilments_booking_id_bookings"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_gear_fulfilments_updated_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_gear_fulfilments")),
        sa.UniqueConstraint("booking_id", "item_id", "mode", name="uq_gear_fulfilments_line"),
    )
    op.create_table(
        "travel_credits",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("code", sa.String(length=20), nullable=False),
        sa.Column("customer_id", sa.Uuid(), nullable=False),
        sa.Column("source_booking_id", sa.Uuid(), nullable=False),
        sa.Column("cancellation_id", sa.Uuid(), nullable=False),
        sa.Column("expires_on", sa.Date(), nullable=False),
        sa.Column("note", sa.String(length=255), nullable=True),
        sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True),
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
        sa.ForeignKeyConstraint(
            ["cancellation_id"],
            ["booking_cancellations.id"],
            name=op.f("fk_travel_credits_cancellation_id_booking_cancellations"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["created_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_travel_credits_created_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["customer_id"],
            ["customers.id"],
            name=op.f("fk_travel_credits_customer_id_customers"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["source_booking_id"],
            ["bookings.id"],
            name=op.f("fk_travel_credits_source_booking_id_bookings"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_travel_credits")),
    )
    op.create_index(
        op.f("ix_travel_credits_cancellation_id"),
        "travel_credits",
        ["cancellation_id"],
        unique=False,
    )
    op.create_index(op.f("ix_travel_credits_code"), "travel_credits", ["code"], unique=True)
    op.create_index(
        op.f("ix_travel_credits_customer_id"), "travel_credits", ["customer_id"], unique=False
    )
    op.create_index(
        op.f("ix_travel_credits_source_booking_id"),
        "travel_credits",
        ["source_booking_id"],
        unique=False,
    )
    op.create_table(
        "travel_credit_entries",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("credit_id", sa.Uuid(), nullable=False),
        sa.Column("booking_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("amount_paise", sa.Integer(), nullable=False),
        sa.Column("idempotency_key", sa.String(length=64), nullable=True),
        sa.Column("note", sa.String(length=255), nullable=True),
        sa.Column("created_by_admin_id", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "(kind IN ('ISSUE', 'RESTORE') AND amount_paise > 0)"
            " OR (kind IN ('REDEEM', 'CANCEL') AND amount_paise < 0)",
            name=op.f("ck_travel_credit_entries_credit_entry_sign"),
        ),
        sa.ForeignKeyConstraint(
            ["booking_id"],
            ["bookings.id"],
            name=op.f("fk_travel_credit_entries_booking_id_bookings"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["created_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_travel_credit_entries_created_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["credit_id"],
            ["travel_credits.id"],
            name=op.f("fk_travel_credit_entries_credit_id_travel_credits"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_travel_credit_entries")),
        sa.UniqueConstraint("booking_id", "idempotency_key", name="uq_travel_credit_entries_key"),
    )
    op.create_index(
        op.f("ix_travel_credit_entries_booking_id"),
        "travel_credit_entries",
        ["booking_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_travel_credit_entries_credit_id"),
        "travel_credit_entries",
        ["credit_id"],
        unique=False,
    )
    op.add_column(
        "booking_cancellations",
        sa.Column("credited_paise", sa.Integer(), server_default="0", nullable=False),
    )
    op.add_column(
        "bookings",
        sa.Column("cancellation_policy_accepted_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "bookings",
        sa.Column("credit_applied_paise", sa.Integer(), server_default="0", nullable=False),
    )
    op.add_column(
        "bookings",
        sa.Column("credit_issued_paise", sa.Integer(), server_default="0", nullable=False),
    )
    op.add_column(
        "bookings", sa.Column("moved_in_paise", sa.Integer(), server_default="0", nullable=False)
    )
    op.add_column(
        "bookings", sa.Column("moved_out_paise", sa.Integer(), server_default="0", nullable=False)
    )
    op.create_check_constraint(
        op.f("ck_bookings_non_negative_credit_figures"),
        "bookings",
        "credit_applied_paise >= 0 AND credit_issued_paise >= 0"
        " AND moved_in_paise >= 0 AND moved_out_paise >= 0",
    )
    op.add_column("site_settings", sa.Column("travel_credit_config", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("site_settings", "travel_credit_config")
    op.drop_constraint(op.f("ck_bookings_non_negative_credit_figures"), "bookings", type_="check")
    op.drop_column("bookings", "moved_out_paise")
    op.drop_column("bookings", "moved_in_paise")
    op.drop_column("bookings", "credit_issued_paise")
    op.drop_column("bookings", "credit_applied_paise")
    op.drop_column("bookings", "cancellation_policy_accepted_at")
    op.drop_column("booking_cancellations", "credited_paise")
    op.drop_index(op.f("ix_travel_credit_entries_credit_id"), table_name="travel_credit_entries")
    op.drop_index(op.f("ix_travel_credit_entries_booking_id"), table_name="travel_credit_entries")
    op.drop_table("travel_credit_entries")
    op.drop_index(op.f("ix_travel_credits_source_booking_id"), table_name="travel_credits")
    op.drop_index(op.f("ix_travel_credits_customer_id"), table_name="travel_credits")
    op.drop_index(op.f("ix_travel_credits_code"), table_name="travel_credits")
    op.drop_index(op.f("ix_travel_credits_cancellation_id"), table_name="travel_credits")
    op.drop_table("travel_credits")
    op.drop_table("gear_fulfilments")
    op.drop_index(op.f("ix_booking_transfers_new_booking_id"), table_name="booking_transfers")
    op.drop_index(op.f("ix_booking_transfers_booking_id"), table_name="booking_transfers")
    op.drop_table("booking_transfers")
