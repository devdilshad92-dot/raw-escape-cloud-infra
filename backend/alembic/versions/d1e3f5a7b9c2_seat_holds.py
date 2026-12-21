"""Create seat_holds table for time-limited institutional seat holds.

Revision ID: d1e3f5a7b9c2
Revises: c0f2a4b6d8e1
Create Date: 2026-12-21
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "d1e3f5a7b9c2"
down_revision: str | None = "c0f2a4b6d8e1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "seat_holds",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("batch_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("label", sa.String(length=150), nullable=False),
        sa.Column("seats", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=12), server_default="ACTIVE", nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("lead_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("quotation_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("note", sa.String(length=300), nullable=True),
        sa.Column("created_by_admin_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("converted_booking_id", sa.Uuid(as_uuid=True), nullable=True),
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
            "seats >= 1 AND seats <= 500",
            name=op.f("ck_seat_holds_seats_range"),
        ),
        sa.CheckConstraint(
            "status IN ('ACTIVE','RELEASED','EXPIRED','CONVERTED')",
            name=op.f("ck_seat_holds_valid_status"),
        ),
        sa.ForeignKeyConstraint(
            ["batch_id"],
            ["batches.id"],
            name=op.f("fk_seat_holds_batch_id_batches"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["lead_id"],
            ["enquiry_leads.id"],
            name=op.f("fk_seat_holds_lead_id_enquiry_leads"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["quotation_id"],
            ["quotations.id"],
            name=op.f("fk_seat_holds_quotation_id_quotations"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["created_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_seat_holds_created_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["converted_booking_id"],
            ["bookings.id"],
            name=op.f("fk_seat_holds_converted_booking_id_bookings"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_seat_holds")),
    )
    op.create_index(op.f("ix_seat_holds_batch_id"), "seat_holds", ["batch_id"], unique=False)
    op.create_index(
        op.f("ix_seat_holds_status_expires_at"),
        "seat_holds",
        ["status", "expires_at"],
        unique=False,
    )


def downgrade() -> None:
    # Return seats held by active holds to batches before dropping the table.
    op.execute(
        """
        UPDATE batches AS b
        SET blocked_seats = GREATEST(0, b.blocked_seats - held.seats)
        FROM (
            SELECT batch_id, SUM(seats) AS seats
            FROM seat_holds
            WHERE status = 'ACTIVE'
            GROUP BY batch_id
        ) AS held
        WHERE b.id = held.batch_id
        """
    )
    # Seats returned above may reopen departures that the holds had filled.
    op.execute(
        """
        UPDATE batches
        SET status = 'OPEN'
        WHERE status = 'FULL'
          AND total_seats > booked_seats + reserved_seats + blocked_seats
          AND id IN (SELECT DISTINCT batch_id FROM seat_holds WHERE status = 'ACTIVE')
        """
    )
    op.drop_index(op.f("ix_seat_holds_status_expires_at"), table_name="seat_holds")
    op.drop_index(op.f("ix_seat_holds_batch_id"), table_name="seat_holds")
    op.drop_table("seat_holds")
