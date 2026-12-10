"""Add manifest fields (referral source, forest permit, DOB, ID proof) and finance P&L tables."""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "a1b2c3d4e5f6"
down_revision: str | None = "f9b2c4d6e8a1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "bookings", sa.Column("lead_referral_source", sa.String(length=80), nullable=True)
    )
    op.add_column(
        "bookings",
        sa.Column(
            "forest_permit_taken",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )

    op.add_column("travelers", sa.Column("dob", sa.Date(), nullable=True))
    op.add_column("travelers", sa.Column("id_proof_type", sa.String(length=32), nullable=True))
    op.add_column("travelers", sa.Column("id_proof_number", sa.String(length=64), nullable=True))
    op.add_column(
        "travelers",
        sa.Column(
            "forest_permit_taken",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )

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


def downgrade() -> None:
    op.drop_index("ix_monthly_overheads_month", table_name="monthly_overheads")
    op.drop_table("monthly_overheads")
    op.drop_index("ix_batch_expenses_batch_id", table_name="batch_expenses")
    op.drop_table("batch_expenses")
    op.drop_column("travelers", "forest_permit_taken")
    op.drop_column("travelers", "id_proof_number")
    op.drop_column("travelers", "id_proof_type")
    op.drop_column("travelers", "dob")
    op.drop_column("bookings", "forest_permit_taken")
    op.drop_column("bookings", "lead_referral_source")

