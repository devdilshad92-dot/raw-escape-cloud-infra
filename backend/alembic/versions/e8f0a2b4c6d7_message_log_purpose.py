"""Record why a follow-up message was opened (abandoned checkout, review, and so on).

Revision ID: e8f0a2b4c6d7
Revises: d7e9f1a3b5c6
Create Date: 2026-12-24
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "e8f0a2b4c6d7"
down_revision: str | Sequence[str] | None = "d7e9f1a3b5c6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Earlier rows were not follow-ups, so they keep no purpose.
    op.add_column("message_log", sa.Column("purpose", sa.String(length=24), nullable=True))
    op.create_check_constraint(
        op.f("ck_message_log_valid_purpose"),
        "message_log",
        "purpose IS NULL OR purpose IN "
        "('ABANDONED_CHECKOUT', 'REVIEW_REQUEST', 'INACTIVE_CUSTOMER', 'QUOTE_EXPIRING')",
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_message_log_valid_purpose"), "message_log", type_="check")
    op.drop_column("message_log", "purpose")
