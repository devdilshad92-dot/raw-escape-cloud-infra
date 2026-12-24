"""Create traveler_invitations table for private per-participant group links."""

import sqlalchemy as sa

from alembic import op

revision = "d5a1c7e3b9f2"
down_revision = "c4935ba45ee8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "traveler_invitations",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("booking_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("traveler_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("label", sa.String(length=80), nullable=True),
        sa.Column("created_via", sa.String(length=16), nullable=False),
        sa.Column("created_by_admin_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_opened_at", sa.DateTime(timezone=True), nullable=True),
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
            "created_via IN ('STAFF', 'COORDINATOR')",
            name=op.f("ck_traveler_invitations_valid_created_via"),
        ),
        sa.ForeignKeyConstraint(
            ["booking_id"],
            ["bookings.id"],
            name=op.f("fk_traveler_invitations_booking_id_bookings"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["traveler_id"],
            ["travelers.id"],
            name=op.f("fk_traveler_invitations_traveler_id_travelers"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["created_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_traveler_invitations_created_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_traveler_invitations")),
        sa.UniqueConstraint("token_hash", name=op.f("uq_traveler_invitations_token_hash")),
    )
    op.create_index(
        op.f("ix_traveler_invitations_booking_id"),
        "traveler_invitations",
        ["booking_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_traveler_invitations_booking_id"), table_name="traveler_invitations")
    op.drop_table("traveler_invitations")
