"""Add saved_reports, automation_rules, and automation_runs tables.

Revision ID: a7c9e1f3b5d8
Revises: f6b8d0e2a4c7
Create Date: 2026-12-19 09:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a7c9e1f3b5d8"
down_revision: str | None = "f6b8d0e2a4c7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "saved_reports",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("admin_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("config", sa.JSON(), nullable=False),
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
            ["admin_id"],
            ["admin_users.id"],
            name=op.f("fk_saved_reports_admin_id_admin_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_saved_reports")),
    )
    op.create_index(op.f("ix_saved_reports_admin_id"), "saved_reports", ["admin_id"], unique=False)

    op.create_table(
        "automation_rules",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("trigger", sa.String(length=40), nullable=False),
        sa.Column("conditions", sa.JSON(), server_default="{}", nullable=False),
        sa.Column("action", sa.String(length=40), nullable=False),
        sa.Column("action_config", sa.JSON(), server_default="{}", nullable=False),
        sa.Column("is_active", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("activated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_checked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_by", sa.Uuid(as_uuid=True), nullable=True),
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
            "trigger IN ('LEAD_STALE', 'FOLLOWUP_OVERDUE', 'DEPARTURE_IN_DAYS',"
            " 'BALANCE_DUE_IN_DAYS', 'BOOKING_CONFIRMED', 'WAITLIST_SEATS_FREE')",
            name=op.f("ck_automation_rules_valid_trigger"),
        ),
        sa.CheckConstraint(
            "action IN ('CREATE_TASK', 'NOTIFY_STAFF', 'ADD_CUSTOMER_TAG')",
            name=op.f("ck_automation_rules_valid_action"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["admin_users.id"],
            name=op.f("fk_automation_rules_created_by_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_automation_rules")),
    )
    op.create_index(
        op.f("ix_automation_rules_trigger"), "automation_rules", ["trigger"], unique=False
    )

    op.create_table(
        "automation_runs",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("rule_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("subject_type", sa.String(length=40), nullable=False),
        sa.Column("subject_id", sa.String(length=120), nullable=False),
        sa.Column("dedupe_key", sa.String(length=220), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("attempts", sa.Integer(), server_default="1", nullable=False),
        sa.Column("error_code", sa.String(length=100), nullable=True),
        sa.Column("next_retry_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "status IN ('DONE', 'FAILED', 'SKIPPED')",
            name=op.f("ck_automation_runs_valid_status"),
        ),
        sa.CheckConstraint(
            "attempts >= 1",
            name=op.f("ck_automation_runs_positive_attempts"),
        ),
        sa.ForeignKeyConstraint(
            ["rule_id"],
            ["automation_rules.id"],
            name=op.f("fk_automation_runs_rule_id_automation_rules"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_automation_runs")),
    )
    op.create_index(
        op.f("ix_automation_runs_dedupe_key"), "automation_runs", ["dedupe_key"], unique=True
    )
    op.create_index(
        op.f("ix_automation_runs_next_retry_at"),
        "automation_runs",
        ["next_retry_at"],
        unique=False,
    )
    op.create_index(
        op.f("ix_automation_runs_rule_id"), "automation_runs", ["rule_id"], unique=False
    )
    op.create_index(
        op.f("ix_automation_runs_status"), "automation_runs", ["status"], unique=False
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_automation_runs_status"), table_name="automation_runs")
    op.drop_index(op.f("ix_automation_runs_rule_id"), table_name="automation_runs")
    op.drop_index(op.f("ix_automation_runs_next_retry_at"), table_name="automation_runs")
    op.drop_index(op.f("ix_automation_runs_dedupe_key"), table_name="automation_runs")
    op.drop_table("automation_runs")

    op.drop_index(op.f("ix_automation_rules_trigger"), table_name="automation_rules")
    op.drop_table("automation_rules")

    op.drop_index(op.f("ix_saved_reports_admin_id"), table_name="saved_reports")
    op.drop_table("saved_reports")
