"""trip page brochure section settings

Revision ID: d4e5f6a7b8c9
Revises: ab12cd34ef56
Create Date: 2026-12-21
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "d4e5f6a7b8c9"
down_revision: str | None = "ab12cd34ef56"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "site_settings",
        sa.Column(
            "brochure_section_enabled",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
    )
    op.add_column(
        "site_settings",
        sa.Column("brochure_picker_templates", sa.JSON(), nullable=True),
    )
    op.add_column(
        "site_settings",
        sa.Column("brochure_section_copy", sa.JSON(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("site_settings", "brochure_section_copy")
    op.drop_column("site_settings", "brochure_picker_templates")
    op.drop_column("site_settings", "brochure_section_enabled")
