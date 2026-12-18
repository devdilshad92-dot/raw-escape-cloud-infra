"""add departure operations tables, traveller check-in, and operations config

Revision ID: c4e6f8a0b2d5
Revises: b3d5f7a9c1e2
Create Date: 2026-12-19 04:15:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c4e6f8a0b2d5"
down_revision: str | Sequence[str] | None = "b3d5f7a9c1e2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "batch_operations",
        sa.Column("batch_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("vehicle_type", sa.String(length=60), nullable=True),
        sa.Column("vehicle_registration", sa.String(length=20), nullable=True),
        sa.Column("driver_name", sa.String(length=150), nullable=True),
        sa.Column("driver_phone", sa.String(length=20), nullable=True),
        sa.Column("stay_name", sa.String(length=150), nullable=True),
        sa.Column("stay_contact_name", sa.String(length=150), nullable=True),
        sa.Column("stay_contact_phone", sa.String(length=20), nullable=True),
        sa.Column("reporting_note", sa.Text(), nullable=True),
        sa.Column("min_seats", sa.Integer(), nullable=True),
        sa.Column("updated_by_admin_id", sa.Uuid(as_uuid=True), nullable=True),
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
            "min_seats IS NULL OR min_seats > 0",
            name=op.f("ck_batch_operations_positive_min_seats"),
        ),
        sa.ForeignKeyConstraint(
            ["batch_id"],
            ["batches.id"],
            name=op.f("fk_batch_operations_batch_id_batches"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_batch_operations_updated_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("batch_id", name=op.f("pk_batch_operations")),
    )
    op.create_table(
        "batch_checklist_ticks",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("batch_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("item_key", sa.String(length=40), nullable=False),
        sa.Column("done_by_admin_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column(
            "done_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["batch_id"],
            ["batches.id"],
            name=op.f("fk_batch_checklist_ticks_batch_id_batches"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["done_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_batch_checklist_ticks_done_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_batch_checklist_ticks")),
        sa.UniqueConstraint(
            "batch_id",
            "item_key",
            name="uq_batch_checklist_ticks_batch_id_item_key",
        ),
    )
    op.create_index(
        op.f("ix_batch_checklist_ticks_batch_id"),
        "batch_checklist_ticks",
        ["batch_id"],
        unique=False,
    )
    op.add_column(
        "travelers",
        sa.Column("checked_in_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.execute(
        sa.text(
            "UPDATE travelers SET checked_in_at = ("
            "SELECT bookings.checked_in_at FROM bookings "
            "WHERE bookings.id = travelers.booking_id"
            ") WHERE EXISTS ("
            "SELECT 1 FROM bookings "
            "WHERE bookings.id = travelers.booking_id "
            "AND bookings.checked_in_at IS NOT NULL"
            ")"
        )
    )
    op.add_column(
        "site_settings",
        sa.Column("operations_config", sa.JSON(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("site_settings", "operations_config")
    op.drop_column("travelers", "checked_in_at")
    op.drop_index(
        op.f("ix_batch_checklist_ticks_batch_id"),
        table_name="batch_checklist_ticks",
    )
    op.drop_table("batch_checklist_ticks")
    op.drop_table("batch_operations")
