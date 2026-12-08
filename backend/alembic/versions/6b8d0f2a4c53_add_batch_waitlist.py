"""add batch waitlist entries

Revision ID: 6b8d0f2a4c53
Revises: 5a7c9e1b3d42
Create Date: 2026-12-09 11:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "6b8d0f2a4c53"
down_revision: str | Sequence[str] | None = "5a7c9e1b3d42"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "batch_waitlist_entries",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("batch_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=150), nullable=False),
        sa.Column("email", sa.String(length=255), nullable=False),
        sa.Column("phone", sa.String(length=32), nullable=False),
        sa.Column("seats_requested", sa.Integer(), nullable=False),
        sa.Column("whatsapp_opt_in", sa.Boolean(), nullable=False),
        sa.Column("notified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("notification_status", sa.String(length=80), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "seats_requested BETWEEN 1 AND 20",
            name=op.f("ck_batch_waitlist_entries_seats_requested_range"),
        ),
        sa.ForeignKeyConstraint(
            ["batch_id"],
            ["batches.id"],
            name=op.f("fk_batch_waitlist_entries_batch_id_batches"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_batch_waitlist_entries")),
        sa.UniqueConstraint("batch_id", "email", name="uq_batch_waitlist_entries_batch_id_email"),
    )
    op.create_index(
        op.f("ix_batch_waitlist_entries_batch_id"),
        "batch_waitlist_entries",
        ["batch_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_batch_waitlist_entries_batch_id"), table_name="batch_waitlist_entries")
    op.drop_table("batch_waitlist_entries")
