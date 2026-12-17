"""link booking referrals to staff

Revision ID: a2c4e6f8b0d1
Revises: f3b5d7e9a1c4
Create Date: 2026-12-17 12:30:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "a2c4e6f8b0d1"
down_revision: str | Sequence[str] | None = "f3b5d7e9a1c4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("bookings", sa.Column("referred_by_admin_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        op.f("fk_bookings_referred_by_admin_id_admin_users"),
        "bookings",
        "admin_users",
        ["referred_by_admin_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        op.f("ix_bookings_referred_by_admin_id"),
        "bookings",
        ["referred_by_admin_id"],
        unique=False,
    )

    op.execute(
        sa.text(
            r"""
            WITH unique_staff AS (
                SELECT
                    lower(regexp_replace(btrim(full_name), '\s+', ' ', 'g')) AS norm_name,
                    (array_agg(id))[1] AS staff_id
                FROM admin_users
                GROUP BY lower(regexp_replace(btrim(full_name), '\s+', ' ', 'g'))
                HAVING count(*) = 1
            )
            UPDATE bookings
            SET referred_by_admin_id = unique_staff.staff_id
            FROM unique_staff
            WHERE bookings.referred_by_admin_id IS NULL
              AND bookings.lead_referral_source IS NOT NULL
              AND lower(regexp_replace(btrim(bookings.lead_referral_source), '\s+', ' ', 'g'))
                  = unique_staff.norm_name
            """
        )
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_bookings_referred_by_admin_id"), table_name="bookings")
    op.drop_constraint(
        op.f("fk_bookings_referred_by_admin_id_admin_users"),
        "bookings",
        type_="foreignkey",
    )
    op.drop_column("bookings", "referred_by_admin_id")
