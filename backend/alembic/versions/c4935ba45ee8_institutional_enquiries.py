"""Retain organization and exact headcount on group enquiries."""

import sqlalchemy as sa

from alembic import op

revision = "c4935ba45ee8"
down_revision = "af321bdec672"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("enquiry_leads", sa.Column("organization", sa.String(150)))
    op.add_column("enquiry_leads", sa.Column("organization_type", sa.String(10)))
    op.add_column("enquiry_leads", sa.Column("headcount", sa.Integer()))


def downgrade() -> None:
    for field in ("headcount", "organization_type", "organization"):
        op.drop_column("enquiry_leads", field)
