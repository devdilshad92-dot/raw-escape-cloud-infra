"""add promo codes, trip group discounts, and booking price breakdown

Revision ID: 4e8a2c6d1f37
Revises: 9b1d3f5e7a20
Create Date: 2026-12-08 22:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "4e8a2c6d1f37"
down_revision: str | Sequence[str] | None = "9b1d3f5e7a20"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "promo_codes",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("code", sa.String(length=32), nullable=False),
        sa.Column("description", sa.String(length=200), nullable=True),
        sa.Column("discount_type", sa.String(length=10), nullable=False),
        sa.Column("discount_value", sa.Integer(), nullable=False),
        sa.Column("max_discount_inr", sa.Integer(), nullable=True),
        sa.Column("min_seats", sa.Integer(), nullable=False),
        sa.Column("min_subtotal_inr", sa.Integer(), nullable=True),
        sa.Column("starts_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("ends_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("max_uses", sa.Integer(), nullable=True),
        sa.Column("max_uses_per_email", sa.Integer(), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "discount_type IN ('PERCENT', 'FLAT')", name=op.f("ck_promo_codes_discount_type_valid")
        ),
        sa.CheckConstraint(
            "discount_value > 0", name=op.f("ck_promo_codes_positive_discount_value")
        ),
        sa.CheckConstraint(
            "discount_type <> 'PERCENT' OR discount_value <= 90",
            name=op.f("ck_promo_codes_percent_within_limit"),
        ),
        sa.CheckConstraint(
            "max_discount_inr IS NULL OR max_discount_inr > 0",
            name=op.f("ck_promo_codes_positive_max_discount"),
        ),
        sa.CheckConstraint(
            "min_seats BETWEEN 1 AND 20", name=op.f("ck_promo_codes_min_seats_range")
        ),
        sa.CheckConstraint(
            "min_subtotal_inr IS NULL OR min_subtotal_inr >= 0",
            name=op.f("ck_promo_codes_non_negative_min_subtotal"),
        ),
        sa.CheckConstraint(
            "max_uses IS NULL OR max_uses > 0", name=op.f("ck_promo_codes_positive_max_uses")
        ),
        sa.CheckConstraint(
            "max_uses_per_email IS NULL OR max_uses_per_email > 0",
            name=op.f("ck_promo_codes_positive_max_uses_per_email"),
        ),
        sa.CheckConstraint(
            "starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at",
            name=op.f("ck_promo_codes_valid_window"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_promo_codes")),
    )
    op.create_index(op.f("ix_promo_codes_code"), "promo_codes", ["code"], unique=True)

    op.create_table(
        "promo_code_trips",
        sa.Column("promo_code_id", sa.Uuid(), nullable=False),
        sa.Column("trip_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["promo_code_id"],
            ["promo_codes.id"],
            name=op.f("fk_promo_code_trips_promo_code_id_promo_codes"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["trip_id"],
            ["trips.id"],
            name=op.f("fk_promo_code_trips_trip_id_trips"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("promo_code_id", "trip_id", name=op.f("pk_promo_code_trips")),
    )

    op.add_column("trips", sa.Column("group_discount_min_seats", sa.Integer(), nullable=True))
    op.add_column("trips", sa.Column("group_discount_percent", sa.Integer(), nullable=True))
    op.create_check_constraint(
        op.f("ck_trips_group_discount_valid"),
        "trips",
        "(group_discount_min_seats IS NULL AND group_discount_percent IS NULL)"
        " OR (group_discount_min_seats BETWEEN 2 AND 20"
        " AND group_discount_percent BETWEEN 1 AND 50)",
    )

    # Existing bookings were never discounted: subtotal = total, discounts = 0.
    op.add_column("bookings", sa.Column("subtotal_inr", sa.Integer(), nullable=True))
    op.execute("UPDATE bookings SET subtotal_inr = total_amount_inr")
    op.alter_column("bookings", "subtotal_inr", nullable=False)
    op.add_column("bookings", sa.Column("group_discount_percent", sa.Integer(), nullable=True))
    op.add_column(
        "bookings",
        sa.Column("group_discount_inr", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "bookings",
        sa.Column("promo_discount_inr", sa.Integer(), nullable=False, server_default="0"),
    )
    op.alter_column("bookings", "group_discount_inr", server_default=None)
    op.alter_column("bookings", "promo_discount_inr", server_default=None)
    op.add_column("bookings", sa.Column("promo_code_id", sa.Uuid(), nullable=True))
    op.add_column("bookings", sa.Column("promo_code", sa.String(length=32), nullable=True))
    op.create_index(op.f("ix_bookings_promo_code_id"), "bookings", ["promo_code_id"], unique=False)
    op.create_foreign_key(
        op.f("fk_bookings_promo_code_id_promo_codes"),
        "bookings",
        "promo_codes",
        ["promo_code_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_check_constraint(
        op.f("ck_bookings_non_negative_discounts"),
        "bookings",
        "group_discount_inr >= 0 AND promo_discount_inr >= 0",
    )
    op.create_check_constraint(
        op.f("ck_bookings_total_matches_breakdown"),
        "bookings",
        "total_amount_inr = subtotal_inr - group_discount_inr - promo_discount_inr",
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_bookings_total_matches_breakdown"), "bookings", type_="check")
    op.drop_constraint(op.f("ck_bookings_non_negative_discounts"), "bookings", type_="check")
    op.drop_constraint(
        op.f("fk_bookings_promo_code_id_promo_codes"), "bookings", type_="foreignkey"
    )
    op.drop_index(op.f("ix_bookings_promo_code_id"), table_name="bookings")
    op.drop_column("bookings", "promo_code")
    op.drop_column("bookings", "promo_code_id")
    op.drop_column("bookings", "promo_discount_inr")
    op.drop_column("bookings", "group_discount_inr")
    op.drop_column("bookings", "group_discount_percent")
    op.drop_column("bookings", "subtotal_inr")

    op.drop_constraint(op.f("ck_trips_group_discount_valid"), "trips", type_="check")
    op.drop_column("trips", "group_discount_percent")
    op.drop_column("trips", "group_discount_min_seats")

    op.drop_table("promo_code_trips")
    op.drop_index(op.f("ix_promo_codes_code"), table_name="promo_codes")
    op.drop_table("promo_codes")
