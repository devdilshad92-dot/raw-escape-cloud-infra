"""Media library service: record public image uploads, filter, usage scan, safe delete."""

import json
import uuid

from pydantic.alias_generators import to_camel
from sqlalchemy import JSON, String, Text, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.models import (
    AdminUser,
    AuditLog,
    BrochureDraft,
    BrochurePreset,
    ContentPage,
    MediaAsset,
    SiteSettings,
    SocialGalleryItem,
    Trip,
)
from app.schemas.cms_depth import (
    MediaAssetResponse,
    MediaAssetUpdateRequest,
    MediaUsageItem,
    MediaUsageResponse,
)
from app.services.media_storage import MediaStorage


async def record_public_image_asset(
    db: AsyncSession,
    *,
    object_key: str,
    url: str,
    content_type: str,
    size: int,
    width: int | None = None,
    height: int | None = None,
    alt_text: str = "",
    uploaded_by: uuid.UUID | None = None,
) -> MediaAsset:
    """Insert a MediaAsset row for a public image upload (never called for private prefixes)."""
    asset = MediaAsset(
        object_key=object_key,
        url=url,
        content_type=content_type,
        size=size,
        width=width,
        height=height,
        alt_text=alt_text,
        tags=[],
        uploaded_by=uploaded_by,
    )
    db.add(asset)
    return asset


async def list_media_assets(
    db: AsyncSession,
    *,
    tag: str | None = None,
    search: str | None = None,
    content_type: str | None = None,
    limit: int = 100,
    offset: int = 0,
) -> list[MediaAssetResponse]:
    stmt = select(MediaAsset).order_by(MediaAsset.created_at.desc())
    if content_type:
        stmt = stmt.where(MediaAsset.content_type == content_type.strip().lower())
    if search:
        term = search.strip()
        stmt = stmt.where(
            MediaAsset.alt_text.icontains(term, autoescape=True)
            | MediaAsset.object_key.icontains(term, autoescape=True)
        )
    rows = (await db.execute(stmt)).scalars().all()
    if tag:
        wanted = tag.strip().lower()
        rows = [r for r in rows if wanted in [t.lower() for t in (r.tags or [])]]
    clamped_limit = max(1, min(limit, 200))
    clamped_offset = max(0, offset)
    page = rows[clamped_offset : clamped_offset + clamped_limit]
    return [MediaAssetResponse.model_validate(r) for r in page]


async def get_media_asset(db: AsyncSession, asset_id: uuid.UUID) -> MediaAssetResponse:
    asset = await db.get(MediaAsset, asset_id)
    if asset is None:
        raise NotFoundError("Media asset was not found.")
    return MediaAssetResponse.model_validate(asset)


async def update_media_asset(
    db: AsyncSession,
    asset_id: uuid.UUID,
    payload: MediaAssetUpdateRequest,
    *,
    admin: AdminUser,
) -> MediaAssetResponse:
    asset = await db.get(MediaAsset, asset_id)
    if asset is None:
        raise NotFoundError("Media asset was not found.")
    changes = payload.model_dump(exclude_unset=True)
    for field, value in changes.items():
        setattr(asset, field, value)
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="media.asset_updated",
            resource_type="media_asset",
            resource_id=str(asset.id),
            details={"fields": sorted(changes.keys())},
        )
    )
    await db.commit()
    await db.refresh(asset)
    return MediaAssetResponse.model_validate(asset)


# Everything that can show a public image, and how to name each row to staff.
_USAGE_SOURCES = (
    (SiteSettings, "SITE_SETTINGS", lambda row: "Site settings"),
    (Trip, "TRIP", lambda row: row.title),
    (SocialGalleryItem, "SOCIAL_GALLERY", lambda row: row.caption or "Social gallery photo"),
    (ContentPage, "CONTENT_PAGE", lambda row: row.title),
    (BrochurePreset, "BROCHURE_PRESET", lambda row: row.name),
    (BrochureDraft, "BROCHURE_DRAFT", lambda row: row.name),
)


async def find_media_usage(db: AsyncSession, asset: MediaAsset) -> list[MediaUsageItem]:
    """Find the image in every text and JSON column, so a new field is covered as well.

    Matches the unique object key: the same file may be saved as a full or a site-relative URL.
    """
    usages: list[MediaUsageItem] = []
    for model, resource_type, label in _USAGE_SOURCES:
        columns = [
            column.key
            for column in model.__table__.columns
            if isinstance(column.type, String | Text | JSON)
        ]
        for row in (await db.scalars(select(model))).all():
            for key in columns:
                value = getattr(row, key)
                text = value if isinstance(value, str) else json.dumps(value)
                if asset.object_key in text:
                    usages.append(
                        MediaUsageItem(
                            resource_type=resource_type,
                            resource_id=str(row.id),
                            label=label(row),
                            field=to_camel(key),
                        )
                    )
    return usages


async def get_media_usage(db: AsyncSession, asset_id: uuid.UUID) -> MediaUsageResponse:
    asset = await db.get(MediaAsset, asset_id)
    if asset is None:
        raise NotFoundError("Media asset was not found.")
    usages = await find_media_usage(db, asset)
    return MediaUsageResponse(asset_id=asset.id, url=asset.url, usages=usages)


async def delete_media_asset(
    db: AsyncSession,
    asset_id: uuid.UUID,
    *,
    admin: AdminUser,
    storage: MediaStorage,
) -> None:
    asset = await db.get(MediaAsset, asset_id)
    if asset is None:
        raise NotFoundError("Media asset was not found.")

    usages = await find_media_usage(db, asset)
    if usages:
        places = ", ".join(f"{u.label} ({u.field})" for u in usages[:5])
        raise ConflictError(f"This image is still in use and cannot be deleted: {places}.")

    # Delete the underlying object first; if storage fails, keep the DB row intact.
    try:
        await storage.delete(asset.object_key)
    except Exception as exc:
        raise AppError(
            "Could not delete the file from storage; the media record was kept.",
            status_code=502,
            code="storage_delete_failed",
        ) from exc

    key = asset.object_key
    await db.delete(asset)
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="media.asset_deleted",
            resource_type="media_asset",
            resource_id=str(asset_id),
            details={"object_key": key},
        )
    )
    await db.commit()
