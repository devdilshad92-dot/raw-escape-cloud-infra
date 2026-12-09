"""add enquiry leads, lead popup settings and Google Sheets sync settings

Revision ID: c3d5e7f9a1b4
Revises: b2c4d6e8f0a3
Create Date: 2026-12-10 12:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c3d5e7f9a1b4"
down_revision: str | Sequence[str] | None = "b2c4d6e8f0a3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_POPUP_SUBTITLE = (
    "Share your name and WhatsApp number and our team will send dates, prices and the brochure."
)


def upgrade() -> None:
    op.create_table(
        "enquiry_leads",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("full_name", sa.String(length=120), nullable=False),
        sa.Column("phone", sa.String(length=16), nullable=False),
        sa.Column("interested_trip_slug", sa.String(length=120), nullable=True),
        sa.Column("preferred_month", sa.Integer(), nullable=True),
        sa.Column("group_size", sa.String(length=4), nullable=True),
        sa.Column("source_channel", sa.String(length=20), nullable=False),
        sa.Column("source_page", sa.String(length=300), nullable=True),
        sa.Column("lead_score", sa.String(length=4), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("agent_notes", sa.Text(), nullable=True),
        sa.Column("google_sheet_synced_at", sa.DateTime(timezone=True), nullable=True),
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
        sa.CheckConstraint(
            "source_channel IN ('WEBSITE_POPUP', 'ENQUIRE_LINK', 'INSTAGRAM', 'WHATSAPP', "
            "'META_AD', 'SEASON_NOTIFY')",
            name=op.f("ck_enquiry_leads_valid_source"),
        ),
        sa.CheckConstraint(
            "lead_score IN ('HOT', 'WARM', 'LOW')", name=op.f("ck_enquiry_leads_valid_score")
        ),
        sa.CheckConstraint(
            "status IN ('NEW', 'CONTACTED', 'CONVERTED', 'CLOSED')",
            name=op.f("ck_enquiry_leads_valid_status"),
        ),
        sa.CheckConstraint(
            "group_size IS NULL OR group_size IN ('1', '2-3', '4-6', '7+')",
            name=op.f("ck_enquiry_leads_valid_group_size"),
        ),
        sa.CheckConstraint(
            "preferred_month IS NULL OR preferred_month BETWEEN 1 AND 12",
            name=op.f("ck_enquiry_leads_valid_preferred_month"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_enquiry_leads")),
    )
    op.create_index("ix_enquiry_leads_phone_created_at", "enquiry_leads", ["phone", "created_at"])
    op.create_index(op.f("ix_enquiry_leads_lead_score"), "enquiry_leads", ["lead_score"])
    op.create_index(op.f("ix_enquiry_leads_status"), "enquiry_leads", ["status"])

    op.add_column(
        "site_settings",
        sa.Column("lead_popup_enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.add_column(
        "site_settings",
        sa.Column("lead_popup_delay_seconds", sa.Integer(), nullable=False, server_default="6"),
    )
    for name, length, default in (
        ("lead_popup_badge", 40, "Trek Concierge"),
        ("lead_popup_title", 120, "Plan your next trek with a specialist"),
        ("lead_popup_subtitle", 300, _POPUP_SUBTITLE),
        ("lead_popup_cta_label", 40, "Get trek details"),
    ):
        op.add_column(
            "site_settings",
            sa.Column(name, sa.String(length=length), nullable=False, server_default=default),
        )
    op.add_column("site_settings", sa.Column("enquiry_page", sa.JSON(), nullable=True))
    op.add_column(
        "site_settings", sa.Column("social_webhook_secret", sa.String(length=128), nullable=True)
    )
    op.add_column(
        "site_settings",
        sa.Column(
            "enable_google_sheets_sync", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
    )
    op.add_column(
        "site_settings",
        sa.Column("google_sheets_webhook_url", sa.String(length=500), nullable=True),
    )
    op.create_check_constraint(
        op.f("ck_site_settings_valid_lead_popup_delay_seconds"),
        "site_settings",
        "lead_popup_delay_seconds BETWEEN 0 AND 120",
    )


def downgrade() -> None:
    op.drop_constraint(
        op.f("ck_site_settings_valid_lead_popup_delay_seconds"), "site_settings", type_="check"
    )
    for name in (
        "google_sheets_webhook_url",
        "enable_google_sheets_sync",
        "social_webhook_secret",
        "enquiry_page",
        "lead_popup_cta_label",
        "lead_popup_subtitle",
        "lead_popup_title",
        "lead_popup_badge",
        "lead_popup_delay_seconds",
        "lead_popup_enabled",
    ):
        op.drop_column("site_settings", name)
    op.drop_index(op.f("ix_enquiry_leads_status"), table_name="enquiry_leads")
    op.drop_index(op.f("ix_enquiry_leads_lead_score"), table_name="enquiry_leads")
    op.drop_index("ix_enquiry_leads_phone_created_at", table_name="enquiry_leads")
    op.drop_table("enquiry_leads")
