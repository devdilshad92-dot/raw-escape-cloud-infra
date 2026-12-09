"""add the visual altitude benchmark scale settings

Revision ID: b4c6d8e0f2a5
Revises: a3b5c7e9f1d4
Create Date: 2026-12-09 20:30:00.000000
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b4c6d8e0f2a5"
down_revision: str | Sequence[str] | None = "a3b5c7e9f1d4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DEFAULT_ALTITUDE_SCALE = {
    "enabled": True,
    "heading": "Elevation Benchmark Scale",
    "subtitle": "Compare this trek's highest point against famous Himalayan and Ghats heights.",
    "landmarks": [
        {"name": "Sea Level", "altitude_m": 0},
        {"name": "Munnar / Anamudi", "altitude_m": 2695},
        {"name": "Kedarkantha Summit", "altitude_m": 3810},
        {"name": "Everest Base Camp", "altitude_m": 5364},
    ],
}


def upgrade() -> None:
    op.add_column("site_settings", sa.Column("altitude_scale", sa.JSON(), nullable=True))
    op.execute(
        sa.text("UPDATE site_settings SET altitude_scale = CAST(:cfg AS JSON)").bindparams(
            cfg=json.dumps(_DEFAULT_ALTITUDE_SCALE)
        )
    )


def downgrade() -> None:
    op.drop_column("site_settings", "altitude_scale")

