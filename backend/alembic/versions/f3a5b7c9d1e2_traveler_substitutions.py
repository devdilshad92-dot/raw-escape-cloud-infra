"""Add traveller substitutions.

Revision ID: f3a5b7c9d1e2
Revises: e2f4a6b8c0d1
Create Date: 2026-12-21
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "f3a5b7c9d1e2"
down_revision: str | None = "e2f4a6b8c0d1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("travelers", sa.Column("replaced_by_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "fk_travelers_replaced_by_id_travelers",
        "travelers",
        "travelers",
        ["replaced_by_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_table(
        "traveler_substitutions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("booking_id", sa.Uuid(), nullable=False),
        sa.Column("old_traveler_id", sa.Uuid(), nullable=True),
        sa.Column("new_traveler_id", sa.Uuid(), nullable=True),
        sa.Column("old_name", sa.String(length=150), nullable=False),
        sa.Column("new_name", sa.String(length=150), nullable=False),
        sa.Column("reason", sa.String(length=200), nullable=False),
        sa.Column("admin_id", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.ForeignKeyConstraint(["booking_id"], ["bookings.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["old_traveler_id"], ["travelers.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["new_traveler_id"], ["travelers.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["admin_id"], ["admin_users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_traveler_substitutions_booking_id"),
        "traveler_substitutions",
        ["booking_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_traveler_substitutions_booking_id"), table_name="traveler_substitutions")
    op.drop_table("traveler_substitutions")
    op.drop_constraint("fk_travelers_replaced_by_id_travelers", "travelers", type_="foreignkey")
    op.drop_column("travelers", "replaced_by_id")
