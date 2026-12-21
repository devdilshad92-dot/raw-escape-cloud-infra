"""Add organizations and booking coordinator fields.

Revision ID: a4b6c8d0e2f3
Revises: f3a5b7c9d1e2
Create Date: 2026-12-21
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "a4b6c8d0e2f3"
down_revision: str | None = "f3a5b7c9d1e2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_LINKED = ("enquiry_leads", "quotations", "bookings")


def upgrade() -> None:
    op.create_table(
        "organizations",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=150), nullable=False),
        sa.Column("normalized_name", sa.String(length=150), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("city", sa.String(length=80), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "kind IN ('COLLEGE', 'COMPANY')", name=op.f("ck_organizations_valid_kind")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_organizations")),
    )
    op.create_index("ix_organizations_normalized_name", "organizations", ["normalized_name"])
    for table in _LINKED:
        op.add_column(table, sa.Column("organization_id", sa.Uuid(), nullable=True))
        op.create_foreign_key(
            op.f(f"fk_{table}_organization_id_organizations"),
            table,
            "organizations",
            ["organization_id"],
            ["id"],
            ondelete="SET NULL",
        )
        op.create_index(op.f(f"ix_{table}_organization_id"), table, ["organization_id"])
    op.add_column("bookings", sa.Column("coordinator_name", sa.String(length=150), nullable=True))
    op.add_column("bookings", sa.Column("coordinator_phone", sa.String(length=32), nullable=True))
    op.add_column("bookings", sa.Column("coordinator_email", sa.String(length=255), nullable=True))


def downgrade() -> None:
    op.drop_column("bookings", "coordinator_email")
    op.drop_column("bookings", "coordinator_phone")
    op.drop_column("bookings", "coordinator_name")
    for table in _LINKED:
        op.drop_index(op.f(f"ix_{table}_organization_id"), table_name=table)
        op.drop_constraint(
            op.f(f"fk_{table}_organization_id_organizations"), table, type_="foreignkey"
        )
        op.drop_column(table, "organization_id")
    op.drop_index("ix_organizations_normalized_name", table_name="organizations")
    op.drop_table("organizations")
