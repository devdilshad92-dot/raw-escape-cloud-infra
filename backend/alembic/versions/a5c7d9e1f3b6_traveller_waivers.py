"""traveller waivers

Revision ID: a5c7d9e1f3b6
Revises: f4b6c8d0e2a5
Create Date: 2026-12-19
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "a5c7d9e1f3b6"
down_revision: str | None = "f4b6c8d0e2a5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "waiver_versions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=True),
        sa.Column("status", sa.String(length=12), nullable=False),
        sa.Column("title", sa.String(length=150), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("guardian_statement", sa.Text(), nullable=False),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("published_by_admin_id", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "status IN ('DRAFT', 'PUBLISHED', 'RETIRED')",
            name=op.f("ck_waiver_versions_valid_waiver_status"),
        ),
        sa.CheckConstraint(
            "status = 'DRAFT' OR (version IS NOT NULL AND published_at IS NOT NULL)",
            name=op.f("ck_waiver_versions_published_has_version"),
        ),
        sa.ForeignKeyConstraint(
            ["published_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_waiver_versions_published_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_waiver_versions")),
        sa.UniqueConstraint("version", name=op.f("uq_waiver_versions_version")),
    )
    op.create_index(
        "uq_waiver_versions_one_published",
        "waiver_versions",
        ["status"],
        unique=True,
        postgresql_where=sa.text("status = 'PUBLISHED'"),
        sqlite_where=sa.text("status = 'PUBLISHED'"),
    )
    op.create_table(
        "waiver_signatures",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("waiver_version_id", sa.Uuid(), nullable=False),
        sa.Column("traveler_id", sa.Uuid(), nullable=True),
        sa.Column("booking_reference", sa.String(length=32), nullable=False),
        sa.Column("trip_title", sa.String(length=200), nullable=False),
        sa.Column("trek_start_date", sa.Date(), nullable=False),
        sa.Column("traveler_name", sa.String(length=150), nullable=False),
        sa.Column("is_minor", sa.Boolean(), nullable=False),
        sa.Column("signer_name", sa.String(length=150), nullable=False),
        sa.Column("guardian_relationship", sa.String(length=40), nullable=True),
        sa.Column("guardian_phone", sa.String(length=32), nullable=True),
        sa.Column("signature_kind", sa.String(length=8), nullable=False),
        sa.Column("strokes", sa.JSON(), nullable=False),
        sa.Column("collected_by_admin_id", sa.Uuid(), nullable=True),
        sa.Column(
            "signed_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "signature_kind IN ('DRAWN', 'TYPED')",
            name=op.f("ck_waiver_signatures_valid_signature_kind"),
        ),
        sa.CheckConstraint(
            "NOT is_minor OR (guardian_relationship IS NOT NULL AND guardian_phone IS NOT NULL)",
            name=op.f("ck_waiver_signatures_minor_has_guardian"),
        ),
        sa.ForeignKeyConstraint(
            ["waiver_version_id"],
            ["waiver_versions.id"],
            name=op.f("fk_waiver_signatures_waiver_version_id_waiver_versions"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["traveler_id"],
            ["travelers.id"],
            name=op.f("fk_waiver_signatures_traveler_id_travelers"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["collected_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_waiver_signatures_collected_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_waiver_signatures")),
    )
    for column in ("waiver_version_id", "traveler_id", "booking_reference"):
        op.create_index(op.f(f"ix_waiver_signatures_{column}"), "waiver_signatures", [column])
    # Who signed, as signed: a later change of name or age means signing again.
    op.add_column(
        "travelers", sa.Column("waiver_signed_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column(
        "travelers", sa.Column("waiver_signed_name", sa.String(length=150), nullable=True)
    )
    op.add_column("travelers", sa.Column("waiver_signed_as_minor", sa.Boolean(), nullable=True))


def downgrade() -> None:
    # Stop rather than delete signed legal records.
    signed = op.get_bind().scalar(sa.text("SELECT count(*) FROM waiver_signatures"))
    if signed:
        raise RuntimeError(f"{signed} signed waiver(s) would be lost. Export them first.")
    for column in ("waiver_signed_as_minor", "waiver_signed_name", "waiver_signed_at"):
        op.drop_column("travelers", column)
    op.drop_table("waiver_signatures")
    op.drop_table("waiver_versions")
