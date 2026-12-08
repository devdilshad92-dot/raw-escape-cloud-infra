"""create social gallery items table

Revision ID: 3f9a1c2d7b44
Revises: 64d4cf8c1f80
Create Date: 2026-12-08 18:30:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "3f9a1c2d7b44"
down_revision: str | Sequence[str] | None = "64d4cf8c1f80"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "social_gallery_items",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("image_url", sa.String(length=500), nullable=False),
        sa.Column("image_alt", sa.String(length=300), nullable=False),
        sa.Column("caption", sa.String(length=300), nullable=False),
        sa.Column("post_url", sa.String(length=500), nullable=False),
        sa.Column("display_order", sa.Integer(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_social_gallery_items")),
    )
    op.create_index(
        op.f("ix_social_gallery_items_display_order"),
        "social_gallery_items",
        ["display_order"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_social_gallery_items_display_order"), table_name="social_gallery_items")
    op.drop_table("social_gallery_items")
