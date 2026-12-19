"""signature brochure theme, media focal points and editable brochure copy

Revision ID: d1f3a5b7c9e2
Revises: c9e1f3a5b7d9
Create Date: 2026-12-20
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "d1f3a5b7c9e2"
down_revision: str | None = "c9e1f3a5b7d9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TEN_THEMES = (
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
_ALL_THEMES = (*_TEN_THEMES, "SIGNATURE_EDITORIAL")
_THEME_COLUMNS = (
    ("trips", "brochure_theme", "ck_trips_valid_brochure_theme"),
    (
        "site_settings",
        "featured_brochure_template",
        "ck_site_settings_valid_featured_brochure_template",
    ),
)


def _in_list(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN (" + ", ".join(f"'{v}'" for v in values) + ")"


def _set_allowed_themes(values: tuple[str, ...]) -> None:
    for table, column, constraint in _THEME_COLUMNS:
        op.drop_constraint(op.f(constraint), table, type_="check")
        op.create_check_constraint(op.f(constraint), table, _in_list(column, values))


def upgrade() -> None:
    _set_allowed_themes(_ALL_THEMES)

    # Null pair = centre of the photo.
    op.add_column("media_assets", sa.Column("focal_x", sa.Float(), nullable=True))
    op.add_column("media_assets", sa.Column("focal_y", sa.Float(), nullable=True))
    op.create_check_constraint(
        op.f("ck_media_assets_valid_focal_point"),
        "media_assets",
        "(focal_x IS NULL) = (focal_y IS NULL)"
        " AND (focal_x IS NULL OR (focal_x BETWEEN 0 AND 1 AND focal_y BETWEEN 0 AND 1))",
    )

    op.add_column("site_settings", sa.Column("brochure_copy", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("site_settings", "brochure_copy")

    op.drop_constraint(op.f("ck_media_assets_valid_focal_point"), "media_assets", type_="check")
    op.drop_column("media_assets", "focal_y")
    op.drop_column("media_assets", "focal_x")

    # The older constraint does not know this theme, so those rows return to the default one.
    for table, column, _ in _THEME_COLUMNS:
        op.execute(
            f"UPDATE {table} SET {column} = 'EMERALD_EXPEDITION'"  # noqa: S608
            f" WHERE {column} = 'SIGNATURE_EDITORIAL'"
        )
    _set_allowed_themes(_TEN_THEMES)
