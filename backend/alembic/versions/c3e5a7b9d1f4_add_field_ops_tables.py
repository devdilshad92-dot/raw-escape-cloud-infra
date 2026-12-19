"""Add batch vehicles, batch rooms, traveler assignments, and incident reports.

Revision ID: c3e5a7b9d1f4
Revises: b2d4f6a8c0e3
Create Date: 2026-12-19 00:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "c3e5a7b9d1f4"
down_revision: str | None = "b2d4f6a8c0e3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "batch_vehicles",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("batch_id", sa.Uuid(), nullable=False),
        sa.Column("vendor_id", sa.Uuid(), nullable=True),
        sa.Column("label", sa.String(length=80), nullable=False),
        sa.Column("registration", sa.String(length=30), nullable=True),
        sa.Column("driver_name", sa.String(length=150), nullable=True),
        sa.Column("driver_phone", sa.String(length=20), nullable=True),
        sa.Column("capacity", sa.Integer(), nullable=True),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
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
            "capacity IS NULL OR capacity > 0",
            name=op.f("ck_batch_vehicles_positive_capacity"),
        ),
        sa.ForeignKeyConstraint(
            ["batch_id"],
            ["batches.id"],
            name=op.f("fk_batch_vehicles_batch_id_batches"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["vendor_id"],
            ["vendors.id"],
            name=op.f("fk_batch_vehicles_vendor_id_vendors"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_batch_vehicles")),
    )
    op.create_index(
        op.f("ix_batch_vehicles_batch_id"),
        "batch_vehicles",
        ["batch_id"],
        unique=False,
    )

    op.create_table(
        "batch_rooms",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("batch_id", sa.Uuid(), nullable=False),
        sa.Column("label", sa.String(length=60), nullable=False),
        sa.Column("capacity", sa.Integer(), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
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
            "capacity >= 1 AND capacity <= 20",
            name=op.f("ck_batch_rooms_valid_capacity"),
        ),
        sa.ForeignKeyConstraint(
            ["batch_id"],
            ["batches.id"],
            name=op.f("fk_batch_rooms_batch_id_batches"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_batch_rooms")),
    )
    op.create_index(
        op.f("ix_batch_rooms_batch_id"),
        "batch_rooms",
        ["batch_id"],
        unique=False,
    )

    op.add_column("travelers", sa.Column("vehicle_id", sa.Uuid(), nullable=True))
    op.add_column("travelers", sa.Column("room_id", sa.Uuid(), nullable=True))
    op.create_index(
        op.f("ix_travelers_vehicle_id"), "travelers", ["vehicle_id"], unique=False
    )
    op.create_index(op.f("ix_travelers_room_id"), "travelers", ["room_id"], unique=False)
    op.create_foreign_key(
        op.f("fk_travelers_vehicle_id_batch_vehicles"),
        "travelers",
        "batch_vehicles",
        ["vehicle_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_foreign_key(
        op.f("fk_travelers_room_id_batch_rooms"),
        "travelers",
        "batch_rooms",
        ["room_id"],
        ["id"],
        ondelete="SET NULL",
    )

    op.create_table(
        "incident_reports",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("batch_id", sa.Uuid(), nullable=False),
        sa.Column("booking_id", sa.Uuid(), nullable=True),
        sa.Column("severity", sa.String(length=16), nullable=False),
        sa.Column("category", sa.String(length=24), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("summary", sa.String(length=200), nullable=False),
        sa.Column("details", sa.Text(), nullable=False),
        sa.Column("action_taken", sa.Text(), nullable=True),
        sa.Column("status", sa.String(length=16), server_default="OPEN", nullable=False),
        sa.Column("reported_by", sa.Uuid(), nullable=True),
        sa.Column("resolved_by", sa.Uuid(), nullable=True),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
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
            "severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')",
            name=op.f("ck_incident_reports_valid_severity"),
        ),
        sa.CheckConstraint(
            "category IN ('INJURY', 'ILLNESS', 'WEATHER', 'VEHICLE', "
            "'LOST_PROPERTY', 'CONDUCT', 'OTHER')",
            name=op.f("ck_incident_reports_valid_category"),
        ),
        sa.CheckConstraint(
            "status IN ('OPEN', 'RESOLVED')",
            name=op.f("ck_incident_reports_valid_status"),
        ),
        sa.ForeignKeyConstraint(
            ["batch_id"],
            ["batches.id"],
            name=op.f("fk_incident_reports_batch_id_batches"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["booking_id"],
            ["bookings.id"],
            name=op.f("fk_incident_reports_booking_id_bookings"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["reported_by"],
            ["admin_users.id"],
            name=op.f("fk_incident_reports_reported_by_admin_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["resolved_by"],
            ["admin_users.id"],
            name=op.f("fk_incident_reports_resolved_by_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_incident_reports")),
    )
    op.create_index(
        op.f("ix_incident_reports_batch_id"),
        "incident_reports",
        ["batch_id"],
        unique=False,
    )

    op.execute(
        sa.text(
            """
            INSERT INTO batch_vehicles (
                id, batch_id, label, registration, driver_name, driver_phone, sort_order
            )
            SELECT
                gen_random_uuid(),
                batch_id,
                COALESCE(NULLIF(TRIM(vehicle_type), ''), 'Vehicle'),
                NULLIF(TRIM(vehicle_registration), ''),
                NULLIF(TRIM(driver_name), ''),
                NULLIF(TRIM(driver_phone), ''),
                0
            FROM batch_operations
            WHERE NULLIF(TRIM(vehicle_type), '') IS NOT NULL
               OR NULLIF(TRIM(vehicle_registration), '') IS NOT NULL
               OR NULLIF(TRIM(driver_name), '') IS NOT NULL
               OR NULLIF(TRIM(driver_phone), '') IS NOT NULL
            """
        )
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_incident_reports_batch_id"), table_name="incident_reports")
    op.drop_table("incident_reports")

    op.drop_constraint(
        op.f("fk_travelers_room_id_batch_rooms"), "travelers", type_="foreignkey"
    )
    op.drop_constraint(
        op.f("fk_travelers_vehicle_id_batch_vehicles"), "travelers", type_="foreignkey"
    )
    op.drop_index(op.f("ix_travelers_room_id"), table_name="travelers")
    op.drop_index(op.f("ix_travelers_vehicle_id"), table_name="travelers")
    op.drop_column("travelers", "room_id")
    op.drop_column("travelers", "vehicle_id")

    op.drop_index(op.f("ix_batch_rooms_batch_id"), table_name="batch_rooms")
    op.drop_table("batch_rooms")

    op.drop_index(op.f("ix_batch_vehicles_batch_id"), table_name="batch_vehicles")
    op.drop_table("batch_vehicles")
