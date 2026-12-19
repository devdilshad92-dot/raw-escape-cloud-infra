"""Add form_options (with generic seeds) and trek_templates tables.

Revision ID: a9c1e3f5b7d0
Revises: f8b0d2e4a6c9
Create Date: 2026-12-19 19:16:00.000000
"""

import uuid
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a9c1e3f5b7d0"
down_revision: str | None = "f8b0d2e4a6c9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_SEED_GROUPS: tuple[tuple[str, tuple[str, ...]], ...] = (
    (
        "STAY",
        (
            "Homestay",
            "Hotel",
            "Resort",
            "Campsite",
            "Guest house",
            "Dormitory",
            "Mountain hut",
            "Overnight travel",
            "No overnight stay",
        ),
    ),
    (
        "MEAL",
        (
            "Breakfast",
            "Lunch",
            "Snacks",
            "Dinner",
            "Packed lunch",
            "Tea and coffee",
        ),
    ),
    (
        "DIET",
        (
            "Vegetarian",
            "Non-vegetarian",
            "Vegan",
            "Jain food",
        ),
    ),
    (
        "TERRAIN",
        (
            "Forest",
            "Grassland",
            "Mountain",
            "Rocky",
            "Snow",
            "River crossing",
            "Muddy",
            "Steep ascent",
            "Beach",
            "Waterfall",
        ),
    ),
    (
        "TRANSPORT",
        (
            "Tempo Traveller",
            "Mini bus",
            "Bus",
            "Jeep",
            "SUV",
            "Train",
            "Flight",
            "Local transfer",
            "Self-arrival",
            "Overnight journey",
        ),
    ),
    (
        "SEASON",
        (
            "Winter",
            "Summer",
            "Monsoon",
            "Autumn",
            "Spring",
        ),
    ),
    (
        "DIFFICULTY",
        (
            "Easy",
            "Moderate",
            "Difficult",
        ),
    ),
)


def upgrade() -> None:
    op.create_table(
        "form_options",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("option_group", sa.String(length=20), nullable=False),
        sa.Column("label", sa.String(length=60), nullable=False),
        sa.Column("label_key", sa.String(length=180), nullable=False),
        sa.Column("display_order", sa.Integer(), nullable=False),
        sa.Column("is_active", sa.Boolean(), server_default=sa.true(), nullable=False),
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
            "option_group IN ("
            "'STAY', 'MEAL', 'DIET', 'TERRAIN', 'TRANSPORT', 'SEASON', 'DIFFICULTY')",
            name=op.f("ck_form_options_valid_form_option_group"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_form_options")),
        sa.UniqueConstraint("option_group", "label_key", name="uq_form_options_group_key"),
    )
    op.create_index(op.f("ix_form_options_option_group"), "form_options", ["option_group"])

    seed_table = sa.table(
        "form_options",
        sa.column("id", sa.Uuid()),
        sa.column("option_group", sa.String()),
        sa.column("label", sa.String()),
        sa.column("label_key", sa.String()),
        sa.column("display_order", sa.Integer()),
        sa.column("is_active", sa.Boolean()),
    )
    rows = []
    for group_name, labels in _SEED_GROUPS:
        for order, label in enumerate(labels):
            label_key = " ".join(label.split()).casefold()
            rows.append(
                {
                    "id": uuid.uuid5(
                        uuid.NAMESPACE_URL, f"raw-escape:form-option:{group_name}:{label_key}"
                    ),
                    "option_group": group_name,
                    "label": label,
                    "label_key": label_key,
                    "display_order": order,
                    "is_active": True,
                }
            )
    op.bulk_insert(seed_table, rows)

    op.create_table(
        "trek_templates",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("description", sa.String(length=300), nullable=True),
        sa.Column("content", sa.JSON(), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_by_admin_id", sa.Uuid(), nullable=True),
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
        sa.ForeignKeyConstraint(
            ["created_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_trek_templates_created_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_trek_templates")),
    )


def downgrade() -> None:
    op.drop_table("trek_templates")
    op.drop_index(op.f("ix_form_options_option_group"), table_name="form_options")
    op.drop_table("form_options")
