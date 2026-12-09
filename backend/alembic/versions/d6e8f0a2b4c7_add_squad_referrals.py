"""add squad referral settings on site_settings and personal referral codes on bookings

Revision ID: d6e8f0a2b4c7
Revises: c5d7e9f1a3b6
Create Date: 2026-12-09 20:50:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d6e8f0a2b4c7"
down_revision: str | Sequence[str] | None = "c5d7e9f1a3b6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD_DISCOUNTS = "group_discount_inr >= 0 AND promo_discount_inr >= 0"
_NEW_DISCOUNTS = (
    "group_discount_inr >= 0 AND promo_discount_inr >= 0 AND referral_discount_inr >= 0"
)
_OLD_TOTAL = (
    "total_amount_inr = subtotal_inr - group_discount_inr - promo_discount_inr + addons_total_inr"
)
_NEW_TOTAL = (
    "total_amount_inr = subtotal_inr - group_discount_inr - promo_discount_inr"
    " - referral_discount_inr + addons_total_inr"
)


def upgrade() -> None:
    op.add_column(
        "site_settings",
        sa.Column(
            "enable_squad_referrals", sa.Boolean(), server_default=sa.true(), nullable=False
        ),
    )
    op.add_column(
        "site_settings",
        sa.Column("referral_discount_inr", sa.Integer(), server_default="250", nullable=False),
    )
    op.create_check_constraint(
        op.f("ck_site_settings_non_negative_referral_discount"),
        "site_settings",
        "referral_discount_inr >= 0",
    )

    op.add_column("bookings", sa.Column("squad_referral_code", sa.String(length=24), nullable=True))
    op.create_index(
        op.f("ix_bookings_squad_referral_code"), "bookings", ["squad_referral_code"], unique=True
    )
    op.add_column("bookings", sa.Column("referred_by_booking_id", sa.Uuid(), nullable=True))
    op.create_index(
        op.f("ix_bookings_referred_by_booking_id"),
        "bookings",
        ["referred_by_booking_id"],
        unique=False,
    )
    op.create_foreign_key(
        op.f("fk_bookings_referred_by_booking_id_bookings"),
        "bookings",
        "bookings",
        ["referred_by_booking_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.add_column("bookings", sa.Column("referral_code_used", sa.String(length=24), nullable=True))
    op.add_column(
        "bookings",
        sa.Column("referral_discount_inr", sa.Integer(), server_default="0", nullable=False),
    )

    op.drop_constraint(op.f("ck_bookings_non_negative_discounts"), "bookings", type_="check")
    op.create_check_constraint(
        op.f("ck_bookings_non_negative_discounts"), "bookings", _NEW_DISCOUNTS
    )
    op.drop_constraint(op.f("ck_bookings_total_matches_breakdown"), "bookings", type_="check")
    op.create_check_constraint(
        op.f("ck_bookings_total_matches_breakdown"), "bookings", _NEW_TOTAL
    )


def downgrade() -> None:
    op.execute(
        "DO $$ BEGIN IF EXISTS (SELECT 1 FROM bookings WHERE referral_discount_inr <> 0) THEN "
        "RAISE EXCEPTION 'Bookings with referral discounts exist; downgrade would break totals.'; "
        "END IF; END $$"
    )
    op.drop_constraint(op.f("ck_bookings_total_matches_breakdown"), "bookings", type_="check")
    op.create_check_constraint(
        op.f("ck_bookings_total_matches_breakdown"), "bookings", _OLD_TOTAL
    )
    op.drop_constraint(op.f("ck_bookings_non_negative_discounts"), "bookings", type_="check")
    op.create_check_constraint(
        op.f("ck_bookings_non_negative_discounts"), "bookings", _OLD_DISCOUNTS
    )

    op.drop_column("bookings", "referral_discount_inr")
    op.drop_column("bookings", "referral_code_used")
    op.drop_constraint(
        op.f("fk_bookings_referred_by_booking_id_bookings"), "bookings", type_="foreignkey"
    )
    op.drop_index(op.f("ix_bookings_referred_by_booking_id"), table_name="bookings")
    op.drop_column("bookings", "referred_by_booking_id")
    op.drop_index(op.f("ix_bookings_squad_referral_code"), table_name="bookings")
    op.drop_column("bookings", "squad_referral_code")

    op.drop_constraint(
        op.f("ck_site_settings_non_negative_referral_discount"),
        "site_settings",
        type_="check",
    )
    op.drop_column("site_settings", "referral_discount_inr")
    op.drop_column("site_settings", "enable_squad_referrals")
