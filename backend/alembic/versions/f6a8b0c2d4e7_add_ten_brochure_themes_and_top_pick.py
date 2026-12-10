"""allow all ten brochure themes per trip and add the featured "Top Pick" template setting

Revision ID: f6a8b0c2d4e7
Revises: e5f7a9b1c3d6
Create Date: 2026-12-10 18:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "f6a8b0c2d4e7"
down_revision: str | Sequence[str] | None = "e5f7a9b1c3d6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD_THEMES = ("EMERALD_EXPEDITION", "DESERT_ROYAL", "ALPINE_SNOW")
_NEW_THEMES = (
    "EMERALD_EXPEDITION",
    "DESERT_ROYAL",
    "ALPINE_SNOW",
    "EDITORIAL_HERITAGE",
    "ALPINE_MINIMAL",
    "MIDNIGHT_EXPEDITION",
    "COASTAL_MONSOON",
    "HIMALAYAN_SUNRISE",
    "MISTY_HIGHLANDS",
    "NOMAD_JOURNAL",
)


def _in_list(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN (" + ", ".join(f"'{v}'" for v in values) + ")"


def upgrade() -> None:
    op.drop_constraint(op.f("ck_trips_valid_brochure_theme"), "trips", type_="check")
    op.create_check_constraint(
        op.f("ck_trips_valid_brochure_theme"), "trips", _in_list("brochure_theme", _NEW_THEMES)
    )

    op.add_column(
        "site_settings",
        sa.Column(
            "featured_brochure_template",
            sa.String(length=30),
            nullable=False,
            server_default="EMERALD_EXPEDITION",
        ),
    )
    op.add_column(
        "site_settings",
        sa.Column(
            "featured_brochure_badge_label",
            sa.String(length=40),
            nullable=False,
            server_default="Top Pick",
        ),
    )
    op.create_check_constraint(
        op.f("ck_site_settings_valid_featured_brochure_template"),
        "site_settings",
        _in_list("featured_brochure_template", _NEW_THEMES),
    )


def downgrade() -> None:
    op.drop_constraint(
        op.f("ck_site_settings_valid_featured_brochure_template"), "site_settings", type_="check"
    )
    op.drop_column("site_settings", "featured_brochure_badge_label")
    op.drop_column("site_settings", "featured_brochure_template")

    # Trips on a theme the old constraint does not know fall back to the default edition.
    op.execute(
        "UPDATE trips SET brochure_theme = 'EMERALD_EXPEDITION' WHERE "
        + "NOT ("
        + _in_list("brochure_theme", _OLD_THEMES)
        + ")"
    )
    op.drop_constraint(op.f("ck_trips_valid_brochure_theme"), "trips", type_="check")
    op.create_check_constraint(
        op.f("ck_trips_valid_brochure_theme"), "trips", _in_list("brochure_theme", _OLD_THEMES)
    )
