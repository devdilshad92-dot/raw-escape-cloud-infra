"""Add desk_drafts table and payments.proof_object_key column.

Revision ID: d5f8b1c3e2a4
Revises: c4e7a9b2d1f3
Create Date: 2026-12-19 14:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "d5f8b1c3e2a4"
down_revision: str | None = "c4e7a9b2d1f3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "desk_drafts",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("owner_admin_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("batch_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("label", sa.String(length=80), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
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
            ["owner_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_desk_drafts_owner_admin_id_admin_users"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["batch_id"],
            ["batches.id"],
            name=op.f("fk_desk_drafts_batch_id_batches"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_desk_drafts")),
    )
    op.create_index(
        op.f("ix_desk_drafts_owner_admin_id"),
        "desk_drafts",
        ["owner_admin_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_desk_drafts_batch_id"),
        "desk_drafts",
        ["batch_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_desk_drafts_expires_at"),
        "desk_drafts",
        ["expires_at"],
        unique=False,
    )

    op.add_column(
        "payments",
        sa.Column("proof_object_key", sa.String(length=300), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("payments", "proof_object_key")
    op.drop_index(op.f("ix_desk_drafts_expires_at"), table_name="desk_drafts")
    op.drop_index(op.f("ix_desk_drafts_batch_id"), table_name="desk_drafts")
    op.drop_index(op.f("ix_desk_drafts_owner_admin_id"), table_name="desk_drafts")
    op.drop_table("desk_drafts")
