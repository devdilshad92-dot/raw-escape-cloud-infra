"""add faqs and the beginner guide setting

Revision ID: 9e1a3c5d7f86
Revises: 8d0f2b4c6e75
Create Date: 2026-12-09 15:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "9e1a3c5d7f86"
down_revision: str | Sequence[str] | None = "8d0f2b4c6e75"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "faqs",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("question", sa.String(length=300), nullable=False),
        sa.Column("answer", sa.Text(), nullable=False),
        sa.Column("category", sa.String(length=60), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_faqs")),
    )
    op.create_index(op.f("ix_faqs_sort_order"), "faqs", ["sort_order"], unique=False)
    op.add_column("site_settings", sa.Column("beginner_guide", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("site_settings", "beginner_guide")
    op.drop_index(op.f("ix_faqs_sort_order"), table_name="faqs")
    op.drop_table("faqs")
