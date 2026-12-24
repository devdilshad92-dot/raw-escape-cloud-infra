"""Add organization contact notes and a lead next action.

Revision ID: c6d8e0f2a4b5
Revises: b5c7d9e1f3a4
Create Date: 2026-12-21
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "c6d8e0f2a4b5"
down_revision: str | Sequence[str] | None = "b5c7d9e1f3a4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "organization_contact_notes",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("lead_id", sa.Uuid(), nullable=True),
        sa.Column("booking_id", sa.Uuid(), nullable=True),
        sa.Column("channel", sa.String(length=16), nullable=False),
        sa.Column("summary", sa.Text(), nullable=False),
        sa.Column("admin_id", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "channel IN ('WHATSAPP', 'INSTAGRAM', 'CALL', 'EMAIL', 'MEETING', 'OTHER')",
            name=op.f("ck_organization_contact_notes_valid_channel"),
        ),
        sa.ForeignKeyConstraint(
            ["admin_id"],
            ["admin_users.id"],
            name=op.f("fk_organization_contact_notes_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["booking_id"],
            ["bookings.id"],
            name=op.f("fk_organization_contact_notes_booking_id_bookings"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["lead_id"],
            ["enquiry_leads.id"],
            name=op.f("fk_organization_contact_notes_lead_id_enquiry_leads"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["organization_id"],
            ["organizations.id"],
            name=op.f("fk_organization_contact_notes_organization_id_organizations"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_organization_contact_notes")),
    )
    op.create_index(
        op.f("ix_organization_contact_notes_organization_id"),
        "organization_contact_notes",
        ["organization_id"],
        unique=False,
    )
    op.add_column("enquiry_leads", sa.Column("next_action", sa.String(length=200), nullable=True))


def downgrade() -> None:
    op.drop_column("enquiry_leads", "next_action")
    op.drop_index(
        op.f("ix_organization_contact_notes_organization_id"),
        table_name="organization_contact_notes",
    )
    op.drop_table("organization_contact_notes")
