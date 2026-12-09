"""add offline booking tracking fields and CMS whatsapp templates

Revision ID: e7f9a1b3c5d8
Revises: d6e8f0a2b4c7
Create Date: 2026-12-09 22:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "e7f9a1b3c5d8"
down_revision: str | Sequence[str] | None = "d6e8f0a2b4c7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "site_settings",
        sa.Column("whatsapp_templates", sa.JSON(), nullable=True),
    )

    op.add_column(
        "bookings",
        sa.Column(
            "manual_discount_inr",
            sa.Integer(),
            nullable=False,
            server_default="0",
        ),
    )
    op.add_column(
        "bookings",
        sa.Column("manual_discount_reason", sa.String(length=200), nullable=True),
    )
    op.add_column(
        "bookings",
        sa.Column(
            "booking_source",
            sa.String(length=20),
            nullable=False,
            server_default="WEBSITE",
        ),
    )
    op.add_column(
        "bookings",
        sa.Column("offline_payment_note", sa.String(length=300), nullable=True),
    )
    op.add_column(
        "bookings",
        sa.Column("recorded_by_admin_id", sa.Uuid(), nullable=True),
    )
    op.add_column(
        "bookings",
        sa.Column("checked_in_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "bookings",
        sa.Column("pass_access_token", sa.String(length=64), nullable=True),
    )

    op.create_index(
        op.f("ix_bookings_booking_source"),
        "bookings",
        ["booking_source"],
        unique=False,
    )
    op.create_index(
        op.f("ix_bookings_recorded_by_admin_id"),
        "bookings",
        ["recorded_by_admin_id"],
        unique=False,
    )
    op.create_foreign_key(
        "fk_bookings_recorded_by_admin_id",
        "bookings",
        "admin_users",
        ["recorded_by_admin_id"],
        ["id"],
        ondelete="SET NULL",
    )

    op.drop_constraint("non_negative_discounts", "bookings", type_="check")
    op.drop_constraint("total_matches_breakdown", "bookings", type_="check")
    op.create_check_constraint(
        "non_negative_discounts",
        "bookings",
        "group_discount_inr >= 0 AND promo_discount_inr >= 0"
        " AND referral_discount_inr >= 0 AND manual_discount_inr >= 0",
    )
    op.create_check_constraint(
        "total_matches_breakdown",
        "bookings",
        "total_amount_inr = subtotal_inr - group_discount_inr - promo_discount_inr"
        " - referral_discount_inr - manual_discount_inr + addons_total_inr",
    )
    op.create_check_constraint(
        "valid_booking_source",
        "bookings",
        "booking_source IN ('WEBSITE', 'WHATSAPP', 'PHONE', 'WALK_IN', 'INSTAGRAM')",
    )


def downgrade() -> None:
    op.drop_constraint("valid_booking_source", "bookings", type_="check")
    op.drop_constraint("total_matches_breakdown", "bookings", type_="check")
    op.drop_constraint("non_negative_discounts", "bookings", type_="check")
    op.create_check_constraint(
        "non_negative_discounts",
        "bookings",
        "group_discount_inr >= 0 AND promo_discount_inr >= 0 AND referral_discount_inr >= 0",
    )
    op.create_check_constraint(
        "total_matches_breakdown",
        "bookings",
        "total_amount_inr = subtotal_inr - group_discount_inr - promo_discount_inr"
        " - referral_discount_inr + addons_total_inr",
    )

    op.drop_constraint("fk_bookings_recorded_by_admin_id", "bookings", type_="foreignkey")
    op.drop_index(op.f("ix_bookings_recorded_by_admin_id"), table_name="bookings")
    op.drop_index(op.f("ix_bookings_booking_source"), table_name="bookings")

    op.drop_column("bookings", "pass_access_token")
    op.drop_column("bookings", "checked_in_at")
    op.drop_column("bookings", "recorded_by_admin_id")
    op.drop_column("bookings", "offline_payment_note")
    op.drop_column("bookings", "booking_source")
    op.drop_column("bookings", "manual_discount_reason")
    op.drop_column("bookings", "manual_discount_inr")

    op.drop_column("site_settings", "whatsapp_templates")
