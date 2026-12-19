"""Add CMS depth, scheduled publishing, SEO, redirects, media library, brochure presets, and portal.

Revision ID: e5a7c9d1f3b6
Revises: d4f6b8c0e2a5
Create Date: 2026-12-19 06:30:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e5a7c9d1f3b6"
down_revision: str | Sequence[str] | None = "d4f6b8c0e2a5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Scheduled publishing + SEO columns on trips.
    op.add_column("trips", sa.Column("publish_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("trips", sa.Column("unpublish_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("trips", sa.Column("seo_title", sa.String(length=70), nullable=True))
    op.add_column("trips", sa.Column("seo_description", sa.String(length=170), nullable=True))
    op.add_column("trips", sa.Column("seo_image_url", sa.String(length=500), nullable=True))
    op.add_column(
        "trips",
        sa.Column(
            "seo_noindex", sa.Boolean(), server_default=sa.false(), nullable=False
        ),
    )

    op.create_table(
        "content_versions",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("resource_type", sa.String(length=16), nullable=False),
        sa.Column("resource_id", sa.String(length=64), nullable=False),
        sa.Column("snapshot", sa.JSON(), nullable=False),
        sa.Column("created_by", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column("label", sa.String(length=120), nullable=True),
        sa.CheckConstraint(
            "resource_type IN ('SETTINGS', 'TRIP')",
            name=op.f("ck_content_versions_valid_resource_type"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["admin_users.id"],
            name=op.f("fk_content_versions_created_by_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_content_versions")),
    )
    op.create_index(
        "ix_content_versions_lookup",
        "content_versions",
        ["resource_type", "resource_id", "created_at"],
        unique=False,
    )

    op.create_table(
        "content_pages",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("slug", sa.String(length=120), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("excerpt", sa.String(length=500), nullable=True),
        sa.Column("cover_image_url", sa.String(length=500), nullable=True),
        sa.Column("cover_image_alt", sa.String(length=300), nullable=True),
        sa.Column("blocks", sa.JSON(), nullable=False),
        sa.Column("seo_title", sa.String(length=70), nullable=True),
        sa.Column("seo_description", sa.String(length=170), nullable=True),
        sa.Column("seo_image_url", sa.String(length=500), nullable=True),
        sa.Column(
            "seo_noindex", sa.Boolean(), server_default=sa.false(), nullable=False
        ),
        sa.Column(
            "status", sa.String(length=16), server_default="DRAFT", nullable=False
        ),
        sa.Column("publish_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("author_admin_id", sa.Uuid(as_uuid=True), nullable=True),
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
            "kind IN ('LANDING', 'ARTICLE')",
            name=op.f("ck_content_pages_valid_kind"),
        ),
        sa.CheckConstraint(
            "status IN ('DRAFT', 'PUBLISHED')",
            name=op.f("ck_content_pages_valid_status"),
        ),
        sa.ForeignKeyConstraint(
            ["author_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_content_pages_author_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_content_pages")),
        sa.UniqueConstraint("kind", "slug", name=op.f("uq_content_pages_kind_slug")),
    )

    op.create_table(
        "redirects",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("from_path", sa.String(length=300), nullable=False),
        sa.Column("to_path", sa.String(length=300), nullable=False),
        sa.Column(
            "permanent", sa.Boolean(), server_default=sa.true(), nullable=False
        ),
        sa.Column("created_by", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["admin_users.id"],
            name=op.f("fk_redirects_created_by_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_redirects")),
    )
    op.create_index(
        op.f("ix_redirects_from_path"), "redirects", ["from_path"], unique=True
    )

    op.create_table(
        "media_assets",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("object_key", sa.String(length=400), nullable=False),
        sa.Column("url", sa.String(length=500), nullable=False),
        sa.Column("content_type", sa.String(length=100), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("width", sa.Integer(), nullable=True),
        sa.Column("height", sa.Integer(), nullable=True),
        sa.Column(
            "alt_text", sa.String(length=300), server_default="", nullable=False
        ),
        sa.Column("tags", sa.JSON(), nullable=False),
        sa.Column("uploaded_by", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["uploaded_by"],
            ["admin_users.id"],
            name=op.f("fk_media_assets_uploaded_by_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_media_assets")),
    )
    op.create_index(
        op.f("ix_media_assets_object_key"), "media_assets", ["object_key"], unique=True
    )

    op.create_table(
        "brochure_presets",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("config", sa.JSON(), nullable=False),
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
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["admin_users.id"],
            name=op.f("fk_brochure_presets_created_by_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_brochure_presets")),
    )
    op.create_index(
        op.f("ix_brochure_presets_name"), "brochure_presets", ["name"], unique=True
    )

    op.create_table(
        "change_requests",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("booking_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("message", sa.String(length=1000), nullable=False),
        sa.Column(
            "status", sa.String(length=20), server_default="OPEN", nullable=False
        ),
        sa.Column("staff_note", sa.String(length=500), nullable=True),
        sa.Column("handled_by", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("handled_at", sa.DateTime(timezone=True), nullable=True),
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
            "kind IN ('DATE_CHANGE', 'CANCELLATION', 'DETAILS', 'OTHER')",
            name=op.f("ck_change_requests_valid_kind"),
        ),
        sa.CheckConstraint(
            "status IN ('OPEN', 'APPROVED', 'DECLINED', 'DONE')",
            name=op.f("ck_change_requests_valid_status"),
        ),
        sa.ForeignKeyConstraint(
            ["booking_id"],
            ["bookings.id"],
            name=op.f("fk_change_requests_booking_id_bookings"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["handled_by"],
            ["admin_users.id"],
            name=op.f("fk_change_requests_handled_by_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_change_requests")),
    )
    op.create_index(
        op.f("ix_change_requests_booking_id"),
        "change_requests",
        ["booking_id"],
        unique=False,
    )
    op.create_index(
        "ix_change_requests_booking_status",
        "change_requests",
        ["booking_id", "status"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_change_requests_booking_status", table_name="change_requests")
    op.drop_index(op.f("ix_change_requests_booking_id"), table_name="change_requests")
    op.drop_table("change_requests")

    op.drop_index(op.f("ix_brochure_presets_name"), table_name="brochure_presets")
    op.drop_table("brochure_presets")

    op.drop_index(op.f("ix_media_assets_object_key"), table_name="media_assets")
    op.drop_table("media_assets")

    op.drop_index(op.f("ix_redirects_from_path"), table_name="redirects")
    op.drop_table("redirects")

    op.drop_table("content_pages")

    op.drop_index("ix_content_versions_lookup", table_name="content_versions")
    op.drop_table("content_versions")

    op.drop_column("trips", "seo_noindex")
    op.drop_column("trips", "seo_image_url")
    op.drop_column("trips", "seo_description")
    op.drop_column("trips", "seo_title")
    op.drop_column("trips", "unpublish_at")
    op.drop_column("trips", "publish_at")
