"""Add waitlist offer hold columns, constraints, and lookup index.

Revision ID: a8d4f0b6c2e5
Revises: f7c3e9a5b1d4
Create Date: 2026-12-21
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "a8d4f0b6c2e5"
down_revision: str | None = "f7c3e9a5b1d4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "batch_waitlist_entries",
        sa.Column(
            "offer_status",
            sa.String(length=16),
            nullable=False,
            server_default="WAITING",
        ),
    )
    op.add_column(
        "batch_waitlist_entries",
        sa.Column("offer_token_hash", sa.String(length=64), nullable=True),
    )
    op.add_column(
        "batch_waitlist_entries",
        sa.Column("offered_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "batch_waitlist_entries",
        sa.Column("offer_expires_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "batch_waitlist_entries",
        sa.Column("offer_closed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "batch_waitlist_entries",
        sa.Column("offer_booking_id", sa.Uuid(as_uuid=True), nullable=True),
    )
    op.create_check_constraint(
        op.f("ck_batch_waitlist_entries_valid_offer_status"),
        "batch_waitlist_entries",
        "offer_status IN ('WAITING','OFFERED','ACCEPTED','DECLINED','EXPIRED')",
    )
    op.create_unique_constraint(
        op.f("uq_batch_waitlist_entries_offer_token_hash"),
        "batch_waitlist_entries",
        ["offer_token_hash"],
    )
    op.create_foreign_key(
        op.f("fk_batch_waitlist_entries_offer_booking_id_bookings"),
        "batch_waitlist_entries",
        "bookings",
        ["offer_booking_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        op.f("ix_batch_waitlist_entries_batch_offer_created"),
        "batch_waitlist_entries",
        ["batch_id", "offer_status", "created_at"],
    )


def downgrade() -> None:
    # Give back seats still held by open offers, or they would stay reserved forever.
    op.execute(
        """
        UPDATE batches AS b
        SET reserved_seats = GREATEST(0, b.reserved_seats - held.seats)
        FROM (
            SELECT batch_id, SUM(seats_requested) AS seats
            FROM batch_waitlist_entries
            WHERE offer_status = 'OFFERED'
            GROUP BY batch_id
        ) AS held
        WHERE b.id = held.batch_id
        """
    )
    op.drop_index(
        op.f("ix_batch_waitlist_entries_batch_offer_created"),
        table_name="batch_waitlist_entries",
    )
    op.drop_constraint(
        op.f("fk_batch_waitlist_entries_offer_booking_id_bookings"),
        "batch_waitlist_entries",
        type_="foreignkey",
    )
    op.drop_constraint(
        op.f("uq_batch_waitlist_entries_offer_token_hash"),
        "batch_waitlist_entries",
        type_="unique",
    )
    op.drop_constraint(
        op.f("ck_batch_waitlist_entries_valid_offer_status"),
        "batch_waitlist_entries",
        type_="check",
    )
    op.drop_column("batch_waitlist_entries", "offer_booking_id")
    op.drop_column("batch_waitlist_entries", "offer_closed_at")
    op.drop_column("batch_waitlist_entries", "offer_expires_at")
    op.drop_column("batch_waitlist_entries", "offered_at")
    op.drop_column("batch_waitlist_entries", "offer_token_hash")
    op.drop_column("batch_waitlist_entries", "offer_status")
