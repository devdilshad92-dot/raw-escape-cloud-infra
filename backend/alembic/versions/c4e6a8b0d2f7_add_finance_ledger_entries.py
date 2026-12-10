"""replace fixed-column batch expenses and monthly overheads with an itemized finance ledger

Revision ID: c4e6a8b0d2f7
Revises: a1b2c3d4e5f6
Create Date: 2026-12-11 10:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "c4e6a8b0d2f7"
down_revision: str | Sequence[str] | None = "a1b2c3d4e5f6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "finance_entries",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("category", sa.String(length=32), nullable=False),
        sa.Column("batch_id", sa.Uuid(), nullable=True),
        sa.Column("amount_paise", sa.BigInteger(), nullable=False),
        sa.Column("entry_date", sa.Date(), nullable=False),
        sa.Column("note", sa.String(length=300), nullable=True),
        sa.Column("created_by_admin_id", sa.Uuid(), nullable=True),
        sa.Column("updated_by_admin_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("amount_paise > 0", name="positive_finance_amount"),
        sa.CheckConstraint(
            "kind IN ('EXPENSE', 'MARGIN', 'OVERHEAD')", name="valid_finance_entry_kind"
        ),
        sa.CheckConstraint(
            "(kind = 'EXPENSE' AND batch_id IS NOT NULL) "
            "OR (kind = 'OVERHEAD' AND batch_id IS NULL) "
            "OR kind = 'MARGIN'",
            name="finance_entry_batch_scope",
        ),
        sa.ForeignKeyConstraint(["batch_id"], ["batches.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["created_by_admin_id"], ["admin_users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["updated_by_admin_id"], ["admin_users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_finance_entries_kind", "finance_entries", ["kind"])
    op.create_index("ix_finance_entries_batch_id", "finance_entries", ["batch_id"])
    op.create_index("ix_finance_entries_entry_date", "finance_entries", ["entry_date"])

    # The fixed-column tables from a1b2c3d4e5f6 were never released and are empty wherever
    # that revision ran (dev only), so they are dropped; refuse to drop if they hold data.
    bind = op.get_bind()
    leftover = bind.execute(
        sa.text(
            "SELECT (SELECT COUNT(*) FROM batch_expenses)"
            " + (SELECT COUNT(*) FROM monthly_overheads)"
        )
    ).scalar_one()
    if leftover:
        raise RuntimeError(
            "batch_expenses/monthly_overheads hold data; migrate it to finance_entries first."
        )
    op.drop_index("ix_monthly_overheads_month", table_name="monthly_overheads")
    op.drop_table("monthly_overheads")
    op.drop_index("ix_batch_expenses_batch_id", table_name="batch_expenses")
    op.drop_table("batch_expenses")


def downgrade() -> None:
    op.create_table(
        "batch_expenses",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("batch_id", sa.Uuid(), nullable=False),
        sa.Column("resort_food_inr", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("local_guide_inr", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("taxi_jeep_inr", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("train_tickets_inr", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("coordinator_expense_inr", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("other_expense_inr", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("ticket_margin_inr", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("updated_by_admin_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("resort_food_inr >= 0", name="non_negative_resort_food"),
        sa.CheckConstraint("local_guide_inr >= 0", name="non_negative_local_guide"),
        sa.CheckConstraint("taxi_jeep_inr >= 0", name="non_negative_taxi_jeep"),
        sa.CheckConstraint("train_tickets_inr >= 0", name="non_negative_train_tickets"),
        sa.CheckConstraint("coordinator_expense_inr >= 0", name="non_negative_coordinator_expense"),
        sa.CheckConstraint("other_expense_inr >= 0", name="non_negative_other_expense"),
        sa.CheckConstraint("ticket_margin_inr >= 0", name="non_negative_batch_ticket_margin"),
        sa.ForeignKeyConstraint(["batch_id"], ["batches.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["updated_by_admin_id"], ["admin_users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("batch_id"),
    )
    op.create_index("ix_batch_expenses_batch_id", "batch_expenses", ["batch_id"], unique=True)
    op.create_table(
        "monthly_overheads",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("month", sa.String(length=7), nullable=False),
        sa.Column("marketing_inr", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("salary_inr", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("other_overhead_inr", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("ticket_margin_inr", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("updated_by_admin_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("marketing_inr >= 0", name="non_negative_marketing"),
        sa.CheckConstraint("salary_inr >= 0", name="non_negative_salary"),
        sa.CheckConstraint("other_overhead_inr >= 0", name="non_negative_other_overhead"),
        sa.CheckConstraint("ticket_margin_inr >= 0", name="non_negative_monthly_ticket_margin"),
        sa.ForeignKeyConstraint(["updated_by_admin_id"], ["admin_users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("month"),
    )
    op.create_index("ix_monthly_overheads_month", "monthly_overheads", ["month"], unique=True)
    # Itemized ledger lines cannot be folded back losslessly; they are dropped.
    op.drop_index("ix_finance_entries_entry_date", table_name="finance_entries")
    op.drop_index("ix_finance_entries_batch_id", table_name="finance_entries")
    op.drop_index("ix_finance_entries_kind", table_name="finance_entries")
    op.drop_table("finance_entries")
