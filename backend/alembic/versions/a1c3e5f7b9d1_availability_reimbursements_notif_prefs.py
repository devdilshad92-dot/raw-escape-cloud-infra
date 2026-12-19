"""add staff time off, expense reimbursements, and notification preferences

Revision ID: a1c3e5f7b9d1
Revises: d5f8b1c3e2a4
Create Date: 2026-12-19 14:20:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a1c3e5f7b9d1"
down_revision: str | None = "d5f8b1c3e2a4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "staff_time_off",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("admin_user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=False),
        sa.Column("note", sa.String(length=160), nullable=True),
        sa.Column("created_by_admin_id", sa.Uuid(as_uuid=True), nullable=True),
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
            "end_date >= start_date",
            name=op.f("ck_staff_time_off_valid_staff_time_off_dates"),
        ),
        sa.ForeignKeyConstraint(
            ["admin_user_id"],
            ["admin_users.id"],
            name=op.f("fk_staff_time_off_admin_user_id_admin_users"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["created_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_staff_time_off_created_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_staff_time_off")),
    )
    op.create_index(
        op.f("ix_staff_time_off_admin_user_id"),
        "staff_time_off",
        ["admin_user_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_staff_time_off_start_date"),
        "staff_time_off",
        ["start_date"],
        unique=False,
    )
    op.create_index(
        op.f("ix_staff_time_off_end_date"),
        "staff_time_off",
        ["end_date"],
        unique=False,
    )

    op.add_column(
        "finance_entries",
        sa.Column("paid_by_admin_id", sa.Uuid(as_uuid=True), nullable=True),
    )
    op.add_column(
        "finance_entries",
        sa.Column("reimbursed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "finance_entries",
        sa.Column("reimbursed_by_admin_id", sa.Uuid(as_uuid=True), nullable=True),
    )
    op.add_column(
        "finance_entries",
        sa.Column("reimbursement_method", sa.String(length=20), nullable=True),
    )
    op.add_column(
        "finance_entries",
        sa.Column("reimbursement_reference", sa.String(length=120), nullable=True),
    )
    op.create_index(
        op.f("ix_finance_entries_paid_by_admin_id"),
        "finance_entries",
        ["paid_by_admin_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_finance_entries_reimbursed_at"),
        "finance_entries",
        ["reimbursed_at"],
        unique=False,
    )
    op.create_foreign_key(
        op.f("fk_finance_entries_paid_by_admin_id_admin_users"),
        "finance_entries",
        "admin_users",
        ["paid_by_admin_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_foreign_key(
        op.f("fk_finance_entries_reimbursed_by_admin_id_admin_users"),
        "finance_entries",
        "admin_users",
        ["reimbursed_by_admin_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_check_constraint(
        op.f("ck_finance_entries_valid_reimbursement_method"),
        "finance_entries",
        "reimbursement_method IS NULL OR reimbursement_method IN ('CASH', 'UPI', 'BANK_TRANSFER')",
    )

    op.create_table(
        "admin_notification_prefs",
        sa.Column("admin_user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column(
            "muted_kinds",
            sa.JSON(),
            server_default="[]",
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
            name=op.f("fk_admin_notification_prefs_admin_user_id_admin_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("admin_user_id", name=op.f("pk_admin_notification_prefs")),
    )


def downgrade() -> None:
    op.drop_table("admin_notification_prefs")

    op.drop_constraint(
        op.f("ck_finance_entries_valid_reimbursement_method"),
        "finance_entries",
        type_="check",
    )
    op.drop_constraint(
        op.f("fk_finance_entries_reimbursed_by_admin_id_admin_users"),
        "finance_entries",
        type_="foreignkey",
    )
    op.drop_constraint(
        op.f("fk_finance_entries_paid_by_admin_id_admin_users"),
        "finance_entries",
        type_="foreignkey",
    )
    op.drop_index(op.f("ix_finance_entries_reimbursed_at"), table_name="finance_entries")
    op.drop_index(op.f("ix_finance_entries_paid_by_admin_id"), table_name="finance_entries")
    op.drop_column("finance_entries", "reimbursement_reference")
    op.drop_column("finance_entries", "reimbursement_method")
    op.drop_column("finance_entries", "reimbursed_by_admin_id")
    op.drop_column("finance_entries", "reimbursed_at")
    op.drop_column("finance_entries", "paid_by_admin_id")

    op.drop_index(op.f("ix_staff_time_off_end_date"), table_name="staff_time_off")
    op.drop_index(op.f("ix_staff_time_off_start_date"), table_name="staff_time_off")
    op.drop_index(op.f("ix_staff_time_off_admin_user_id"), table_name="staff_time_off")
    op.drop_table("staff_time_off")
