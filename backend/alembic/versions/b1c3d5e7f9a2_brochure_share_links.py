"""Add private, time-limited brochure links.

Revision ID: b1c3d5e7f9a2
Revises: a0b2c4d6e8f9
Create Date: 2026-12-24
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "b1c3d5e7f9a2"
down_revision: str | Sequence[str] | None = "a0b2c4d6e8f9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "brochure_share_links",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("trip_id", sa.Uuid(), nullable=True),
        sa.Column("lead_id", sa.Uuid(), nullable=True),
        sa.Column("trip_title", sa.String(length=200), nullable=False),
        sa.Column("prepared_for", sa.String(length=120), nullable=True),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("filename", sa.String(length=200), nullable=False),
        sa.Column("pdf_object_key", sa.String(length=300), nullable=True),
        sa.Column("pdf_size_bytes", sa.Integer(), nullable=False),
        sa.Column("open_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("download_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("first_opened_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_opened_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_by_admin_id", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["trip_id"],
            ["trips.id"],
            name=op.f("fk_brochure_share_links_trip_id_trips"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["lead_id"],
            ["enquiry_leads.id"],
            name=op.f("fk_brochure_share_links_lead_id_enquiry_leads"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["created_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_brochure_share_links_created_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_brochure_share_links")),
        sa.UniqueConstraint("token_hash", name=op.f("uq_brochure_share_links_token_hash")),
    )
    op.create_index(op.f("ix_brochure_share_links_trip_id"), "brochure_share_links", ["trip_id"])
    op.create_index(op.f("ix_brochure_share_links_lead_id"), "brochure_share_links", ["lead_id"])


def downgrade() -> None:
    op.drop_index(op.f("ix_brochure_share_links_lead_id"), table_name="brochure_share_links")
    op.drop_index(op.f("ix_brochure_share_links_trip_id"), table_name="brochure_share_links")
    op.drop_table("brochure_share_links")
