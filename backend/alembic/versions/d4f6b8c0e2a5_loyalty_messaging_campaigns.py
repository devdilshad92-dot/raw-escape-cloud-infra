"""Add loyalty_config, loyalty_entries, message_templates, campaigns, and message_log.

Revision ID: d4f6b8c0e2a5
Revises: c3e5a7b9d1f4
Create Date: 2026-12-19 06:10:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d4f6b8c0e2a5"
down_revision: str | Sequence[str] | None = "c3e5a7b9d1f4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("site_settings", sa.Column("loyalty_config", sa.JSON(), nullable=True))

    op.create_table(
        "loyalty_entries",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("customer_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("booking_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("points", sa.Integer(), nullable=False),
        sa.Column("note", sa.String(length=200), nullable=True),
        sa.Column("created_by", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "kind IN ('EARN', 'REDEEM', 'REVERSAL', 'ADJUST', 'EXPIRE')",
            name=op.f("ck_loyalty_entries_valid_kind"),
        ),
        sa.CheckConstraint("points <> 0", name=op.f("ck_loyalty_entries_non_zero_points")),
        sa.ForeignKeyConstraint(
            ["booking_id"],
            ["bookings.id"],
            name=op.f("fk_loyalty_entries_booking_id_bookings"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["admin_users.id"],
            name=op.f("fk_loyalty_entries_created_by_admin_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["customer_id"],
            ["customers.id"],
            name=op.f("fk_loyalty_entries_customer_id_customers"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_loyalty_entries")),
    )
    op.create_index(
        op.f("ix_loyalty_entries_customer_id"), "loyalty_entries", ["customer_id"], unique=False
    )
    op.create_index(
        op.f("ix_loyalty_entries_booking_id"), "loyalty_entries", ["booking_id"], unique=False
    )
    op.create_index(
        "uq_loyalty_entries_booking_earn",
        "loyalty_entries",
        ["booking_id", "kind"],
        unique=True,
        postgresql_where=sa.text("kind = 'EARN' AND booking_id IS NOT NULL"),
    )

    op.create_table(
        "message_templates",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("body", sa.String(length=1000), nullable=False),
        sa.Column("is_active", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "kind IN ('BOOKING', 'BALANCE', 'DEPARTURE', 'FOLLOW_UP', 'CAMPAIGN')",
            name=op.f("ck_message_templates_valid_kind"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_message_templates")),
    )

    op.create_table(
        "campaigns",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("segment", sa.JSON(), nullable=False),
        sa.Column("template_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("status", sa.String(length=16), server_default="DRAFT", nullable=False),
        sa.Column("created_by", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "status IN ('DRAFT', 'ACTIVE', 'DONE')",
            name=op.f("ck_campaigns_valid_status"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["admin_users.id"],
            name=op.f("fk_campaigns_created_by_admin_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["template_id"],
            ["message_templates.id"],
            name=op.f("fk_campaigns_template_id_message_templates"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_campaigns")),
    )
    op.create_index(op.f("ix_campaigns_template_id"), "campaigns", ["template_id"], unique=False)

    op.create_table(
        "message_log",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("customer_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("booking_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("lead_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("template_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("campaign_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("channel", sa.String(length=20), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("created_by", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "channel IN ('WHATSAPP_MANUAL', 'WHATSAPP_API')",
            name=op.f("ck_message_log_valid_channel"),
        ),
        sa.CheckConstraint(
            "status IN ('OPENED', 'SENT', 'FAILED', 'SKIPPED')",
            name=op.f("ck_message_log_valid_status"),
        ),
        sa.ForeignKeyConstraint(
            ["booking_id"],
            ["bookings.id"],
            name=op.f("fk_message_log_booking_id_bookings"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["campaign_id"],
            ["campaigns.id"],
            name=op.f("fk_message_log_campaign_id_campaigns"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["admin_users.id"],
            name=op.f("fk_message_log_created_by_admin_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["customer_id"],
            ["customers.id"],
            name=op.f("fk_message_log_customer_id_customers"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["lead_id"],
            ["enquiry_leads.id"],
            name=op.f("fk_message_log_lead_id_enquiry_leads"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["template_id"],
            ["message_templates.id"],
            name=op.f("fk_message_log_template_id_message_templates"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_message_log")),
    )
    op.create_index(
        op.f("ix_message_log_customer_id"), "message_log", ["customer_id"], unique=False
    )
    op.create_index(op.f("ix_message_log_booking_id"), "message_log", ["booking_id"], unique=False)
    op.create_index(op.f("ix_message_log_lead_id"), "message_log", ["lead_id"], unique=False)
    op.create_index(
        op.f("ix_message_log_template_id"), "message_log", ["template_id"], unique=False
    )
    op.create_index(
        op.f("ix_message_log_campaign_id"), "message_log", ["campaign_id"], unique=False
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_message_log_campaign_id"), table_name="message_log")
    op.drop_index(op.f("ix_message_log_template_id"), table_name="message_log")
    op.drop_index(op.f("ix_message_log_lead_id"), table_name="message_log")
    op.drop_index(op.f("ix_message_log_booking_id"), table_name="message_log")
    op.drop_index(op.f("ix_message_log_customer_id"), table_name="message_log")
    op.drop_table("message_log")

    op.drop_index(op.f("ix_campaigns_template_id"), table_name="campaigns")
    op.drop_table("campaigns")

    op.drop_table("message_templates")

    op.drop_index("uq_loyalty_entries_booking_earn", table_name="loyalty_entries")
    op.drop_index(op.f("ix_loyalty_entries_booking_id"), table_name="loyalty_entries")
    op.drop_index(op.f("ix_loyalty_entries_customer_id"), table_name="loyalty_entries")
    op.drop_table("loyalty_entries")

    op.drop_column("site_settings", "loyalty_config")
