"""add hero slides, autoplay, animation preset and carousel layouts

Revision ID: f8a0b2c4d6e9
Revises: e7f9a1b3c5d8
Create Date: 2026-12-09 23:55:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "f8a0b2c4d6e9"
down_revision: str | Sequence[str] | None = "e7f9a1b3c5d8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "site_settings",
        sa.Column(
            "animation_preset", sa.String(length=12), nullable=False, server_default="CINEMATIC"
        ),
    )
    op.add_column(
        "site_settings",
        sa.Column("hero_slides", sa.JSON(), nullable=False, server_default="[]"),
    )
    op.add_column(
        "site_settings",
        sa.Column("hero_autoplay_ms", sa.Integer(), nullable=False, server_default="5000"),
    )
    op.add_column(
        "site_settings",
        sa.Column(
            "stories_layout", sa.String(length=10), nullable=False, server_default="CAROUSEL"
        ),
    )
    op.add_column(
        "site_settings",
        sa.Column(
            "gallery_layout", sa.String(length=10), nullable=False, server_default="CAROUSEL"
        ),
    )
    op.create_check_constraint(
        "valid_animation_preset",
        "site_settings",
        "animation_preset IN ('NONE', 'SUBTLE', 'CINEMATIC')",
    )
    op.create_check_constraint(
        "valid_hero_autoplay_ms",
        "site_settings",
        "hero_autoplay_ms = 0 OR hero_autoplay_ms BETWEEN 2000 AND 20000",
    )
    op.create_check_constraint(
        "valid_stories_layout", "site_settings", "stories_layout IN ('CAROUSEL', 'GRID')"
    )
    op.create_check_constraint(
        "valid_gallery_layout", "site_settings", "gallery_layout IN ('CAROUSEL', 'GRID')"
    )


def downgrade() -> None:
    op.drop_constraint("valid_gallery_layout", "site_settings", type_="check")
    op.drop_constraint("valid_stories_layout", "site_settings", type_="check")
    op.drop_constraint("valid_hero_autoplay_ms", "site_settings", type_="check")
    op.drop_constraint("valid_animation_preset", "site_settings", type_="check")
    op.drop_column("site_settings", "gallery_layout")
    op.drop_column("site_settings", "stories_layout")
    op.drop_column("site_settings", "hero_autoplay_ms")
    op.drop_column("site_settings", "hero_slides")
    op.drop_column("site_settings", "animation_preset")
