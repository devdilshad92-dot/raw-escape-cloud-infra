"""temporary pauses for payments and offers

Revision ID: b7d9f1a3c5e8
Revises: a5c7d9e1f3b6
Create Date: 2026-12-20
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "b7d9f1a3c5e8"
down_revision: str | None = "a5c7d9e1f3b6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_COLUMNS = (
    "online_payments_paused",
    "promo_codes_paused",
    "squad_referrals_paused",
    "loyalty_paused",
    "travel_credit_paused",
)


def upgrade() -> None:
    for name in _COLUMNS:
        op.add_column(
            "site_settings",
            sa.Column(name, sa.Boolean(), server_default=sa.false(), nullable=False),
        )


def downgrade() -> None:
    for name in reversed(_COLUMNS):
        op.drop_column("site_settings", name)
