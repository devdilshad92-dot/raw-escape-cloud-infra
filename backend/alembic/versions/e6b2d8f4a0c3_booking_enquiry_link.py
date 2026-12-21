"""Link bookings to enquiry leads.

Revision ID: e6b2d8f4a0c3
Revises: d5a1c7e3b9f2
Create Date: 2026-12-21
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "e6b2d8f4a0c3"
down_revision: str | Sequence[str] | None = "d5a1c7e3b9f2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("bookings", sa.Column("enquiry_lead_id", sa.Uuid(), nullable=True))
    op.create_index(
        op.f("ix_bookings_enquiry_lead_id"),
        "bookings",
        ["enquiry_lead_id"],
        unique=False,
    )
    op.create_foreign_key(
        op.f("fk_bookings_enquiry_lead_id_enquiry_leads"),
        "bookings",
        "enquiry_leads",
        ["enquiry_lead_id"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint(
        op.f("fk_bookings_enquiry_lead_id_enquiry_leads"),
        "bookings",
        type_="foreignkey",
    )
    op.drop_index(op.f("ix_bookings_enquiry_lead_id"), table_name="bookings")
    op.drop_column("bookings", "enquiry_lead_id")
