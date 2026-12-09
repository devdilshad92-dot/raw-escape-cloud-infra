"""add post-booking gear add-on payments and their site settings

Payments gain a purpose (BOOKING for existing rows, or ADDONS) and, for add-on orders, the gear
lines they pay for. Site settings gain the post_booking_addons panel config (switched off).

Revision ID: c8d0f2b4a679
Revises: b7c9e1a3f568
Create Date: 2026-12-10 16:00:00.000000
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c8d0f2b4a679"
down_revision: str | Sequence[str] | None = "b7c9e1a3f568"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Frozen defaults written into existing settings so the text lives in the database.
_DEFAULT_POST_BOOKING_ADDONS = {
    "enabled": False,
    "heading": "Add gear to your trip",
    "description": "Rent or buy gear before your departure. It will be ready at the pickup point.",
    "pay_label": "Pay & add gear",
    "success_message": "Gear added. It is now listed on your booking pass.",
}


def upgrade() -> None:
    op.add_column(
        "payments",
        sa.Column("purpose", sa.String(length=20), nullable=False, server_default="BOOKING"),
    )
    op.add_column("payments", sa.Column("addon_lines", sa.JSON(), nullable=True))
    op.create_check_constraint(
        "valid_payment_purpose", "payments", "purpose IN ('BOOKING', 'ADDONS')"
    )
    op.add_column("site_settings", sa.Column("post_booking_addons", sa.JSON(), nullable=True))
    op.execute(
        sa.text("UPDATE site_settings SET post_booking_addons = CAST(:cfg AS JSON)").bindparams(
            cfg=json.dumps(_DEFAULT_POST_BOOKING_ADDONS)
        )
    )


def downgrade() -> None:
    op.drop_column("site_settings", "post_booking_addons")
    op.drop_constraint("valid_payment_purpose", "payments", type_="check")
    op.drop_column("payments", "addon_lines")
    op.drop_column("payments", "purpose")
