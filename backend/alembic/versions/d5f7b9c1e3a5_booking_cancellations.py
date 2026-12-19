"""Add cancellation policies, booking cancellations and cancelled travellers.

Revision ID: d5f7b9c1e3a5
Revises: c4e6a8b0d2f4
Create Date: 2026-12-19 23:00:00.000000
"""

import json
import uuid
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d5f7b9c1e3a5"
down_revision: str | None = "c4e6a8b0d2f4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD_TOTAL = (
    "total_amount_inr = subtotal_inr - group_discount_inr - promo_discount_inr"
    " - referral_discount_inr - manual_discount_inr + addons_total_inr"
)
_NEW_TOTAL = _OLD_TOTAL + " + cancellation_charges_inr"

# The owner's proposal, saved as a draft to edit. It does nothing until it is published.
_PROPOSED_RULES = {
    "tiers": [
        {"min_days_before": 15, "refund_percent": 100},
        {"min_days_before": 8, "refund_percent": 75},
        {"min_days_before": 4, "refund_percent": 50},
        {"min_days_before": 2, "refund_percent": 25},
        {"min_days_before": 0, "refund_percent": 0},
    ],
    "operator_refund_percent": 100,
    "weather_refund_percent": 100,
    "no_show_refund_percent": 0,
}


def upgrade() -> None:
    op.create_table(
        "cancellation_policies",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("trip_id", sa.Uuid(), nullable=True),
        sa.Column("status", sa.String(length=12), nullable=False),
        sa.Column("rules", sa.JSON(), nullable=False),
        sa.Column("effective_from", sa.Date(), nullable=True),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("published_by_admin_id", sa.Uuid(), nullable=True),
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
            "status IN ('DRAFT', 'PUBLISHED', 'RETIRED')",
            name=op.f("ck_cancellation_policies_valid_policy_status"),
        ),
        sa.CheckConstraint(
            "status = 'DRAFT' OR effective_from IS NOT NULL",
            name=op.f("ck_cancellation_policies_published_has_start"),
        ),
        sa.ForeignKeyConstraint(
            ["published_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_cancellation_policies_published_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["trip_id"],
            ["trips.id"],
            name=op.f("fk_cancellation_policies_trip_id_trips"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_cancellation_policies")),
    )
    op.create_index(op.f("ix_cancellation_policies_status"), "cancellation_policies", ["status"])
    op.create_index(op.f("ix_cancellation_policies_trip_id"), "cancellation_policies", ["trip_id"])
    op.execute(
        sa.text(
            "INSERT INTO cancellation_policies (id, name, status, rules)"
            " VALUES (CAST(:id AS uuid), :name, 'DRAFT', CAST(:rules AS json))"
        ).bindparams(
            id=str(uuid.uuid4()),
            name="Proposed policy (not active)",
            rules=json.dumps(_PROPOSED_RULES),
        )
    )

    op.create_table(
        "booking_cancellations",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("booking_id", sa.Uuid(), nullable=False),
        sa.Column("idempotency_key", sa.String(length=64), nullable=False),
        sa.Column("kind", sa.String(length=12), nullable=False),
        sa.Column("reason", sa.String(length=255), nullable=False),
        sa.Column("whole_booking", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("seats", sa.Integer(), nullable=False),
        sa.Column("days_before", sa.Integer(), nullable=False),
        sa.Column("refund_percent", sa.Integer(), nullable=True),
        sa.Column("cancelled_value_inr", sa.Integer(), nullable=False),
        sa.Column("charge_inr", sa.Integer(), nullable=False),
        sa.Column("refundable_paise", sa.Integer(), nullable=False),
        sa.Column("gear_lines", sa.JSON(), nullable=False),
        sa.Column("before", sa.JSON(), nullable=False),
        sa.Column("after", sa.JSON(), nullable=False),
        sa.Column("created_by_admin_id", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "seats > 0", name=op.f("ck_booking_cancellations_positive_cancelled_seats")
        ),
        sa.CheckConstraint(
            "charge_inr >= 0 AND charge_inr <= cancelled_value_inr",
            name=op.f("ck_booking_cancellations_charge_within_value"),
        ),
        sa.CheckConstraint(
            "refundable_paise >= 0", name=op.f("ck_booking_cancellations_non_negative_refundable")
        ),
        sa.CheckConstraint(
            "kind IN ('CUSTOMER', 'OPERATOR', 'WEATHER', 'NO_SHOW')",
            name=op.f("ck_booking_cancellations_valid_cancellation_kind"),
        ),
        sa.ForeignKeyConstraint(
            ["booking_id"],
            ["bookings.id"],
            name=op.f("fk_booking_cancellations_booking_id_bookings"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["created_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_booking_cancellations_created_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_booking_cancellations")),
        sa.UniqueConstraint("booking_id", "idempotency_key", name="uq_booking_cancellations_key"),
    )
    op.create_index(
        op.f("ix_booking_cancellations_booking_id"), "booking_cancellations", ["booking_id"]
    )

    op.add_column(
        "bookings",
        sa.Column("cancellation_charges_inr", sa.Integer(), server_default="0", nullable=False),
    )
    op.add_column("bookings", sa.Column("cancellation_policy_snapshot", sa.JSON(), nullable=True))
    op.create_check_constraint(
        op.f("ck_bookings_non_negative_cancellation_charges"),
        "bookings",
        "cancellation_charges_inr >= 0",
    )
    op.drop_constraint(op.f("ck_bookings_total_matches_breakdown"), "bookings", type_="check")
    op.create_check_constraint(
        op.f("ck_bookings_total_matches_breakdown"), "bookings", _NEW_TOTAL
    )

    op.add_column(
        "travelers", sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True)
    )
    for table in ("travelers", "refunds"):
        op.add_column(table, sa.Column("cancellation_id", sa.Uuid(), nullable=True))
        op.create_foreign_key(
            op.f(f"fk_{table}_cancellation_id_booking_cancellations"),
            table,
            "booking_cancellations",
            ["cancellation_id"],
            ["id"],
            ondelete="SET NULL",
        )
        op.create_index(op.f(f"ix_{table}_cancellation_id"), table, ["cancellation_id"])


def downgrade() -> None:
    for table in ("refunds", "travelers"):
        op.drop_index(op.f(f"ix_{table}_cancellation_id"), table_name=table)
        op.drop_constraint(
            op.f(f"fk_{table}_cancellation_id_booking_cancellations"), table, type_="foreignkey"
        )
        op.drop_column(table, "cancellation_id")
    op.drop_column("travelers", "cancelled_at")

    # Fails if a group was already partly cancelled: its charge has nowhere to go in the old
    # schema, so those bookings need a decision first rather than a silent price change.
    op.drop_constraint(op.f("ck_bookings_total_matches_breakdown"), "bookings", type_="check")
    op.create_check_constraint(
        op.f("ck_bookings_total_matches_breakdown"), "bookings", _OLD_TOTAL
    )
    op.drop_constraint(
        op.f("ck_bookings_non_negative_cancellation_charges"), "bookings", type_="check"
    )
    op.drop_column("bookings", "cancellation_policy_snapshot")
    op.drop_column("bookings", "cancellation_charges_inr")
    op.drop_table("booking_cancellations")
    op.drop_table("cancellation_policies")
