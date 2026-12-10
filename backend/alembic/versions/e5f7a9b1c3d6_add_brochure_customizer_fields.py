"""add brochure customizer fields to trips and brochure branding to site settings

Revision ID: e5f7a9b1c3d6
Revises: d4e6f8a0b2c5
Create Date: 2026-12-10 15:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e5f7a9b1c3d6"
down_revision: str | Sequence[str] | None = "d4e6f8a0b2c5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "trips",
        sa.Column(
            "brochure_theme",
            sa.String(length=30),
            nullable=False,
            server_default="EMERALD_EXPEDITION",
        ),
    )
    op.add_column(
        "trips",
        sa.Column(
            "brochure_cover_layout",
            sa.String(length=30),
            nullable=False,
            server_default="EDITORIAL_COLLAGE",
        ),
    )
    op.add_column("trips", sa.Column("route_label", sa.String(length=200), nullable=True))
    op.add_column("trips", sa.Column("brochure_tagline", sa.String(length=200), nullable=True))
    # Existing rows get empty lists; the ORM supplies [] for new rows.
    op.add_column(
        "trips",
        sa.Column("trip_highlights", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
    )
    op.add_column(
        "trips",
        sa.Column("hotel_details", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
    )
    op.alter_column("trips", "trip_highlights", server_default=None)
    op.alter_column("trips", "hotel_details", server_default=None)
    op.add_column("trips", sa.Column("brochure_sections", sa.JSON(), nullable=True))
    op.create_check_constraint(
        op.f("ck_trips_valid_brochure_theme"),
        "trips",
        "brochure_theme IN ('EMERALD_EXPEDITION', 'DESERT_ROYAL', 'ALPINE_SNOW')",
    )
    op.create_check_constraint(
        op.f("ck_trips_valid_brochure_cover_layout"),
        "trips",
        "brochure_cover_layout IN ('FULL_BLEED', 'EDITORIAL_COLLAGE')",
    )

    op.add_column(
        "site_settings",
        sa.Column(
            "brochure_terms_and_conditions",
            sa.JSON(),
            nullable=False,
            server_default=sa.text("'[]'"),
        ),
    )
    op.add_column(
        "site_settings",
        sa.Column("brochure_phones", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
    )
    op.alter_column("site_settings", "brochure_terms_and_conditions", server_default=None)
    op.alter_column("site_settings", "brochure_phones", server_default=None)
    op.add_column(
        "site_settings", sa.Column("brochure_cancellation_policy", sa.JSON(), nullable=True)
    )
    op.add_column(
        "site_settings", sa.Column("brochure_email", sa.String(length=255), nullable=True)
    )
    op.add_column(
        "site_settings", sa.Column("brochure_website", sa.String(length=255), nullable=True)
    )
    op.add_column(
        "site_settings",
        sa.Column(
            "brochure_watermark_opacity",
            sa.Float(),
            nullable=False,
            server_default=sa.text("0.06"),
        ),
    )
    op.create_check_constraint(
        op.f("ck_site_settings_valid_brochure_watermark_opacity"),
        "site_settings",
        "brochure_watermark_opacity BETWEEN 0 AND 0.3",
    )


def downgrade() -> None:
    op.drop_constraint(
        op.f("ck_site_settings_valid_brochure_watermark_opacity"), "site_settings", type_="check"
    )
    for column in (
        "brochure_watermark_opacity",
        "brochure_website",
        "brochure_email",
        "brochure_cancellation_policy",
        "brochure_phones",
        "brochure_terms_and_conditions",
    ):
        op.drop_column("site_settings", column)

    op.drop_constraint(op.f("ck_trips_valid_brochure_cover_layout"), "trips", type_="check")
    op.drop_constraint(op.f("ck_trips_valid_brochure_theme"), "trips", type_="check")
    for column in (
        "brochure_sections",
        "hotel_details",
        "trip_highlights",
        "brochure_tagline",
        "route_label",
        "brochure_cover_layout",
        "brochure_theme",
    ):
        op.drop_column("trips", column)
