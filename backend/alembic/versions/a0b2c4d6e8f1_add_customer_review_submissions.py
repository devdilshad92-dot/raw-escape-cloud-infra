"""add customer review submission fields

Revision ID: a0b2c4d6e8f1
Revises: 9e1a3c5d7f86
Create Date: 2026-12-09 17:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a0b2c4d6e8f1"
down_revision: str | Sequence[str] | None = "9e1a3c5d7f86"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "reviews",
        sa.Column("source", sa.String(length=20), server_default="ADMIN", nullable=False),
    )
    op.add_column("reviews", sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("reviews", sa.Column("contact_email", sa.String(length=255), nullable=True))
    op.create_check_constraint(
        op.f("ck_reviews_valid_source"), "reviews", "source IN ('ADMIN', 'CUSTOMER')"
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_reviews_valid_source"), "reviews", type_="check")
    op.drop_column("reviews", "contact_email")
    op.drop_column("reviews", "approved_at")
    op.drop_column("reviews", "source")
