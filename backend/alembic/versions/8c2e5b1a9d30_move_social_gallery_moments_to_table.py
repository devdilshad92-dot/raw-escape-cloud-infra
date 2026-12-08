"""move social gallery moments from site settings JSON to table

Revision ID: 8c2e5b1a9d30
Revises: 3f9a1c2d7b44
Create Date: 2026-12-08 18:45:00.000000

Copies each `site_settings.social_gallery["moments"]` entry into
`social_gallery_items`, then removes the `moments` key so photos have a single
source of truth. Downgrade copies rows back into the JSON before deleting them.
"""

import uuid
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "8c2e5b1a9d30"
down_revision: str | Sequence[str] | None = "3f9a1c2d7b44"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

site_settings = sa.table(
    "site_settings",
    sa.column("id", sa.Integer()),
    sa.column("social_gallery", sa.JSON()),
)

social_gallery_items = sa.table(
    "social_gallery_items",
    sa.column("id", sa.Uuid()),
    sa.column("image_url", sa.String()),
    sa.column("image_alt", sa.String()),
    sa.column("caption", sa.String()),
    sa.column("post_url", sa.String()),
    sa.column("display_order", sa.Integer()),
    sa.column("is_active", sa.Boolean()),
)


def upgrade() -> None:
    bind = op.get_bind()
    rows = bind.execute(sa.select(site_settings.c.id, site_settings.c.social_gallery)).all()

    for settings_id, gallery in rows:
        if not isinstance(gallery, dict) or "moments" not in gallery:
            continue

        moments = gallery.get("moments") or []
        items = [
            {
                "id": uuid.uuid4(),
                "image_url": str(moment.get("imageUrl", ""))[:500],
                "image_alt": str(moment.get("imageAlt", ""))[:300],
                "caption": str(moment.get("caption", ""))[:300],
                "post_url": str(moment.get("postUrl", ""))[:500],
                "display_order": index,
                "is_active": True,
            }
            for index, moment in enumerate(moments, start=1)
            if isinstance(moment, dict) and moment.get("imageUrl")
        ]
        if items:
            op.bulk_insert(social_gallery_items, items)

        header = {key: value for key, value in gallery.items() if key != "moments"}
        bind.execute(
            site_settings.update()
            .where(site_settings.c.id == settings_id)
            .values(social_gallery=header)
        )


def downgrade() -> None:
    bind = op.get_bind()
    items = bind.execute(
        sa.select(social_gallery_items)
        .where(social_gallery_items.c.is_active.is_(True))
        .order_by(social_gallery_items.c.display_order)
    ).all()
    moments = [
        {
            "id": str(item.id),
            "caption": item.caption,
            "imageUrl": item.image_url,
            "imageAlt": item.image_alt,
            "postUrl": item.post_url,
        }
        for item in items
    ]

    rows = bind.execute(sa.select(site_settings.c.id, site_settings.c.social_gallery)).all()
    for settings_id, gallery in rows:
        if not isinstance(gallery, dict):
            continue
        bind.execute(
            site_settings.update()
            .where(site_settings.c.id == settings_id)
            .values(social_gallery={**gallery, "moments": moments})
        )

    bind.execute(social_gallery_items.delete())
