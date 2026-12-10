"""add safety waiver fields to bookings

Revision ID: f9b2c4d6e8a1
Revises: f8a0b2c4d6e9
Create Date: 2026-12-10 20:45:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "f9b2c4d6e8a1"
down_revision: str | Sequence[str] | None = ("f8a0b2c4d6e9", "a7c9e1b3d5f8")
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("bookings", sa.Column("blood_group", sa.String(length=8), nullable=True))
    op.add_column("bookings", sa.Column("medical_notes", sa.Text(), nullable=True))
    op.add_column(
        "bookings",
        sa.Column("waiver_accepted_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.drop_constraint("valid_payment_purpose", "payments", type_="check")
    op.create_check_constraint(
        "valid_payment_purpose",
        "payments",
        "purpose IN ('BOOKING', 'ADDONS', 'BALANCE')",
    )


def downgrade() -> None:
    op.drop_constraint("valid_payment_purpose", "payments", type_="check")
    op.create_check_constraint(
        "valid_payment_purpose",
        "payments",
        "purpose IN ('BOOKING', 'ADDONS')",
    )
    op.drop_column("bookings", "waiver_accepted_at")
    op.drop_column("bookings", "medical_notes")
    op.drop_column("bookings", "blood_group")
