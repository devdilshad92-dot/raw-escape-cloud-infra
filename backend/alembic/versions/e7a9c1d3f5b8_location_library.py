"""Add location library tables and optional trip location link.

Revision ID: e7a9c1d3f5b8
Revises: d5f7b9c1e3a5
Create Date: 2026-12-19 23:30:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e7a9c1d3f5b8"
down_revision: str | None = "d5f7b9c1e3a5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "locations",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=150), nullable=False),
        sa.Column("alt_names", sa.JSON(), nullable=False),
        sa.Column("types", sa.JSON(), nullable=False),
        sa.Column("parent_id", sa.Uuid(), nullable=True),
        sa.Column("country", sa.String(length=80), nullable=True),
        sa.Column("country_code", sa.String(length=2), nullable=True),
        sa.Column("state", sa.String(length=80), nullable=True),
        sa.Column("districts", sa.JSON(), nullable=False),
        sa.Column("region", sa.String(length=120), nullable=True),
        sa.Column("town", sa.String(length=120), nullable=True),
        sa.Column("latitude", sa.Float(), nullable=True),
        sa.Column("longitude", sa.Float(), nullable=True),
        sa.Column("elevation_m", sa.Integer(), nullable=True),
        sa.Column("timezone", sa.String(length=64), nullable=True),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("source", sa.String(length=200), nullable=True),
        sa.Column("source_reference", sa.String(length=300), nullable=True),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("verified_by_admin_id", sa.Uuid(), nullable=True),
        sa.Column("is_public", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("search_text", sa.Text(), nullable=False),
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
        sa.CheckConstraint(
            "status IN ('REVIEW', 'VERIFIED')",
            name=op.f("ck_locations_valid_location_status"),
        ),
        sa.CheckConstraint(
            "latitude IS NULL OR (latitude >= -90 AND latitude <= 90)",
            name=op.f("ck_locations_valid_location_latitude"),
        ),
        sa.CheckConstraint(
            "longitude IS NULL OR (longitude >= -180 AND longitude <= 180)",
            name=op.f("ck_locations_valid_location_longitude"),
        ),
        sa.CheckConstraint(
            "(latitude IS NULL) = (longitude IS NULL)",
            name=op.f("ck_locations_location_coordinate_pair"),
        ),
        sa.CheckConstraint(
            "elevation_m IS NULL OR (elevation_m >= -500 AND elevation_m <= 9000)",
            name=op.f("ck_locations_valid_location_elevation"),
        ),
        sa.CheckConstraint(
            "parent_id IS NULL OR parent_id <> id",
            name=op.f("ck_locations_location_not_self_parent"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_locations_created_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["parent_id"],
            ["locations.id"],
            name=op.f("fk_locations_parent_id_locations"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["verified_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_locations_verified_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_locations")),
    )
    op.create_index(op.f("ix_locations_parent_id"), "locations", ["parent_id"])
    op.create_index(op.f("ix_locations_status"), "locations", ["status"])

    op.create_table(
        "location_links",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("location_id", sa.Uuid(), nullable=False),
        sa.Column("related_id", sa.Uuid(), nullable=False),
        sa.Column("relation", sa.String(length=12), nullable=False),
        sa.CheckConstraint(
            "relation IN ('BASE_CAMP', 'SUMMIT', 'START', 'END', 'PICKUP', 'STAY', 'NEARBY')",
            name=op.f("ck_location_links_valid_location_relation"),
        ),
        sa.CheckConstraint(
            "location_id <> related_id",
            name=op.f("ck_location_links_location_link_not_self"),
        ),
        sa.ForeignKeyConstraint(
            ["location_id"],
            ["locations.id"],
            name=op.f("fk_location_links_location_id_locations"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["related_id"],
            ["locations.id"],
            name=op.f("fk_location_links_related_id_locations"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_location_links")),
        sa.UniqueConstraint(
            "location_id", "related_id", "relation", name="uq_location_links_triple"
        ),
    )
    op.create_index(op.f("ix_location_links_location_id"), "location_links", ["location_id"])
    op.create_index(op.f("ix_location_links_related_id"), "location_links", ["related_id"])

    op.add_column("trips", sa.Column("location_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        op.f("fk_trips_location_id_locations"),
        "trips",
        "locations",
        ["location_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_index(op.f("ix_trips_location_id"), "trips", ["location_id"])


def downgrade() -> None:
    op.drop_index(op.f("ix_trips_location_id"), table_name="trips")
    op.drop_constraint(op.f("fk_trips_location_id_locations"), "trips", type_="foreignkey")
    op.drop_column("trips", "location_id")

    op.drop_index(op.f("ix_location_links_related_id"), table_name="location_links")
    op.drop_index(op.f("ix_location_links_location_id"), table_name="location_links")
    op.drop_table("location_links")

    op.drop_index(op.f("ix_locations_status"), table_name="locations")
    op.drop_index(op.f("ix_locations_parent_id"), table_name="locations")
    op.drop_table("locations")
