"""add booking notes, staff tasks, notifications, expense receipts and no-show

Revision ID: d5f7a9b1c3e6
Revises: d5f7a9b1c3e5
Create Date: 2026-12-19 06:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d5f7a9b1c3e6"
down_revision: str | None = "d5f7a9b1c3e5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _created_at() -> sa.Column:
    return sa.Column(
        "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
    )


def upgrade() -> None:
    op.add_column(
        "finance_entries", sa.Column("receipt_object_key", sa.String(length=300), nullable=True)
    )
    op.add_column(
        "travelers", sa.Column("no_show_at", sa.DateTime(timezone=True), nullable=True)
    )

    op.create_table(
        "booking_notes",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("booking_id", sa.Uuid(), nullable=False),
        sa.Column("author_admin_id", sa.Uuid(), nullable=True),
        sa.Column("body", sa.Text(), nullable=False),
        _created_at(),
        sa.ForeignKeyConstraint(
            ["booking_id"],
            ["bookings.id"],
            name=op.f("fk_booking_notes_booking_id_bookings"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["author_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_booking_notes_author_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_booking_notes")),
    )
    op.create_index("ix_booking_notes_booking_id", "booking_notes", ["booking_id"])

    op.create_table(
        "staff_tasks",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("title", sa.String(length=160), nullable=False),
        sa.Column("details", sa.Text(), nullable=True),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("priority", sa.String(length=20), nullable=False),
        sa.Column("due_date", sa.Date(), nullable=True),
        sa.Column("assignee_admin_id", sa.Uuid(), nullable=True),
        sa.Column("created_by_admin_id", sa.Uuid(), nullable=True),
        sa.Column("batch_id", sa.Uuid(), nullable=True),
        sa.Column("booking_id", sa.Uuid(), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        _created_at(),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "status IN ('OPEN', 'IN_PROGRESS', 'DONE')",
            name=op.f("ck_staff_tasks_valid_staff_task_status"),
        ),
        sa.CheckConstraint(
            "priority IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')",
            name=op.f("ck_staff_tasks_valid_staff_task_priority"),
        ),
        sa.ForeignKeyConstraint(
            ["assignee_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_staff_tasks_assignee_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["created_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_staff_tasks_created_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["batch_id"],
            ["batches.id"],
            name=op.f("fk_staff_tasks_batch_id_batches"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["booking_id"],
            ["bookings.id"],
            name=op.f("fk_staff_tasks_booking_id_bookings"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_staff_tasks")),
    )
    op.create_index("ix_staff_tasks_assignee_admin_id", "staff_tasks", ["assignee_admin_id"])
    op.create_index("ix_staff_tasks_batch_id", "staff_tasks", ["batch_id"])
    op.create_index("ix_staff_tasks_booking_id", "staff_tasks", ["booking_id"])

    op.create_table(
        "admin_notifications",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("admin_user_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(length=40), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("tab", sa.String(length=20), nullable=False),
        sa.Column("batch_id", sa.Uuid(), nullable=True),
        sa.Column("task_id", sa.Uuid(), nullable=True),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        _created_at(),
        sa.ForeignKeyConstraint(
            ["admin_user_id"],
            ["admin_users.id"],
            name=op.f("fk_admin_notifications_admin_user_id_admin_users"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["batch_id"],
            ["batches.id"],
            name=op.f("fk_admin_notifications_batch_id_batches"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["task_id"],
            ["staff_tasks.id"],
            name=op.f("fk_admin_notifications_task_id_staff_tasks"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_admin_notifications")),
    )
    op.create_index(
        "ix_admin_notifications_user_created",
        "admin_notifications",
        ["admin_user_id", "created_at"],
    )


def downgrade() -> None:
    op.drop_table("admin_notifications")
    op.drop_table("staff_tasks")
    op.drop_table("booking_notes")
    op.drop_column("travelers", "no_show_at")
    op.drop_column("finance_entries", "receipt_object_key")
