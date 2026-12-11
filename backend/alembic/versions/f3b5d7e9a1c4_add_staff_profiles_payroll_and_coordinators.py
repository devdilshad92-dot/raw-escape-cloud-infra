"""staff profiles, compensation, permission overrides, payouts and batch coordinators

Existing admins get safe defaults: pay_type monthly_salary, all amounts 0, no overrides.

Revision ID: f3b5d7e9a1c4
Revises: e7a9c1d3f5b2
Create Date: 2026-12-11 20:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "f3b5d7e9a1c4"
down_revision: str | Sequence[str] | None = "e7a9c1d3f5b2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("admin_users", sa.Column("phone", sa.String(length=20), nullable=True))
    op.add_column("admin_users", sa.Column("blood_group", sa.String(length=8), nullable=True))
    op.add_column(
        "admin_users", sa.Column("emergency_contact_name", sa.String(length=150), nullable=True)
    )
    op.add_column(
        "admin_users", sa.Column("emergency_contact_phone", sa.String(length=20), nullable=True)
    )
    op.add_column(
        "admin_users", sa.Column("certification_note", sa.String(length=300), nullable=True)
    )
    op.add_column(
        "admin_users",
        sa.Column(
            "pay_type", sa.String(length=20), server_default="monthly_salary", nullable=False
        ),
    )
    for column in (
        "monthly_salary_paise",
        "per_trip_fee_paise",
        "referral_commission_per_seat_paise",
    ):
        op.add_column(
            "admin_users",
            sa.Column(column, sa.BigInteger(), server_default="0", nullable=False),
        )
    op.add_column("admin_users", sa.Column("upi_id", sa.String(length=100), nullable=True))
    op.add_column(
        "admin_users",
        sa.Column("permission_overrides", sa.JSON(), server_default="{}", nullable=False),
    )
    op.create_check_constraint(
        "valid_staff_pay_type",
        "admin_users",
        "pay_type IN ('monthly_salary', 'per_trip_fee', 'commission_only', 'hybrid')",
    )
    op.create_check_constraint(
        "non_negative_staff_pay",
        "admin_users",
        "monthly_salary_paise >= 0 AND per_trip_fee_paise >= 0 "
        "AND referral_commission_per_seat_paise >= 0",
    )

    op.add_column("batches", sa.Column("coordinator_admin_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        op.f("fk_batches_coordinator_admin_id_admin_users"),
        "batches",
        "admin_users",
        ["coordinator_admin_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        op.f("ix_batches_coordinator_admin_id"), "batches", ["coordinator_admin_id"], unique=False
    )

    op.create_table(
        "staff_payouts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("admin_user_id", sa.Uuid(), nullable=False),
        sa.Column("payout_month", sa.String(length=7), nullable=False),
        sa.Column("finance_entry_id", sa.Uuid(), nullable=True),
        sa.Column("base_salary_paise", sa.BigInteger(), nullable=False),
        sa.Column("trip_fees_paise", sa.BigInteger(), nullable=False),
        sa.Column("trip_count", sa.Integer(), nullable=False),
        sa.Column("referral_commission_paise", sa.BigInteger(), nullable=False),
        sa.Column("referred_seats", sa.Integer(), nullable=False),
        sa.Column("total_paise", sa.BigInteger(), nullable=False),
        sa.Column("recorded_by_admin_id", sa.Uuid(), nullable=True),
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
            ["admin_user_id"],
            ["admin_users.id"],
            name=op.f("fk_staff_payouts_admin_user_id_admin_users"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["finance_entry_id"],
            ["finance_entries.id"],
            name=op.f("fk_staff_payouts_finance_entry_id_finance_entries"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["recorded_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_staff_payouts_recorded_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_staff_payouts")),
        sa.UniqueConstraint("admin_user_id", "payout_month", name="uq_staff_payouts_user_month"),
        sa.UniqueConstraint("finance_entry_id", name=op.f("uq_staff_payouts_finance_entry_id")),
    )
    op.create_index(
        op.f("ix_staff_payouts_admin_user_id"), "staff_payouts", ["admin_user_id"], unique=False
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_staff_payouts_admin_user_id"), table_name="staff_payouts")
    op.drop_table("staff_payouts")
    op.drop_index(op.f("ix_batches_coordinator_admin_id"), table_name="batches")
    op.drop_constraint(
        op.f("fk_batches_coordinator_admin_id_admin_users"), "batches", type_="foreignkey"
    )
    op.drop_column("batches", "coordinator_admin_id")
    op.drop_constraint(op.f("ck_admin_users_non_negative_staff_pay"), "admin_users", type_="check")
    op.drop_constraint(op.f("ck_admin_users_valid_staff_pay_type"), "admin_users", type_="check")
    for column in (
        "permission_overrides",
        "upi_id",
        "referral_commission_per_seat_paise",
        "per_trip_fee_paise",
        "monthly_salary_paise",
        "pay_type",
        "certification_note",
        "emergency_contact_phone",
        "emergency_contact_name",
        "blood_group",
        "phone",
    ):
        op.drop_column("admin_users", column)
