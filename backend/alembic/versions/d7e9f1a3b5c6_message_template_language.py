"""Add a language (English or Malayalam) to message templates.

Revision ID: d7e9f1a3b5c6
Revises: c6d8e0f2a4b5
Create Date: 2026-12-21
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "d7e9f1a3b5c6"
down_revision: str | Sequence[str] | None = "c6d8e0f2a4b5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Existing templates were all written in English.
    op.add_column(
        "message_templates",
        sa.Column("language", sa.String(length=2), server_default="en", nullable=False),
    )
    op.create_check_constraint(
        op.f("ck_message_templates_valid_language"),
        "message_templates",
        "language IN ('en', 'ml')",
    )


def downgrade() -> None:
    op.drop_constraint(
        op.f("ck_message_templates_valid_language"), "message_templates", type_="check"
    )
    op.drop_column("message_templates", "language")
