"""API routes for CMS versions, content pages, redirects, media library, and brochure presets."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.cms_depth import (
    AdminContentPageCreateRequest,
    AdminContentPageResponse,
    AdminContentPageUpdateRequest,
    AdminRedirectCreateRequest,
    AdminRedirectUpdateRequest,
    BrochurePresetCreateRequest,
    BrochurePresetResponse,
    BrochurePresetUpdateRequest,
    ContentVersionDetailResponse,
    ContentVersionResource,
    ContentVersionSummaryResponse,
    MediaAssetResponse,
    MediaAssetUpdateRequest,
    MediaUsageResponse,
    PublicContentPageDetail,
    PublicContentPageSummary,
    PublicRedirectResolveResponse,
    RedirectResponse,
)
from app.services.brochure_presets import (
    create_brochure_preset,
    delete_brochure_preset,
    list_brochure_presets,
    update_brochure_preset,
)
from app.services.content_pages import (
    create_admin_page,
    delete_admin_page,
    get_admin_page,
    get_public_page,
    list_admin_pages,
    list_public_articles,
    update_admin_page,
)
from app.services.content_versions import (
    get_content_version,
    list_content_versions,
    restore_content_version,
)
from app.services.media_library import (
    delete_media_asset,
    get_media_asset,
    get_media_usage,
    list_media_assets,
    update_media_asset,
)
from app.services.media_storage import MediaStorage, get_media_storage
from app.services.redirects import (
    create_admin_redirect,
    delete_admin_redirect,
    list_admin_redirects,
    resolve_public_redirect,
    update_admin_redirect,
)

admin_cms_depth_router = APIRouter(prefix="/admin", tags=["admin-cms-depth"])
public_cms_depth_router = APIRouter(prefix="/public", tags=["public-cms-depth"])

_CONTENT_GUARD = require_roles(AdminRoleSlug.CONTENT_MANAGER)
_CONTENT_OR_OPS_GUARD = require_roles(
    AdminRoleSlug.CONTENT_MANAGER, AdminRoleSlug.OPERATIONS_MANAGER
)


# ---------------------------------------------------------------------------
# Version history
# ---------------------------------------------------------------------------


@admin_cms_depth_router.get("/versions", response_model=list[ContentVersionSummaryResponse])
async def admin_list_versions(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
    resource_type: Annotated[ContentVersionResource | None, Query(alias="resourceType")] = None,
    resource_id: Annotated[str | None, Query(alias="resourceId", max_length=64)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
) -> list[ContentVersionSummaryResponse]:
    return await list_content_versions(
        db, resource_type=resource_type, resource_id=resource_id, limit=limit
    )


@admin_cms_depth_router.get("/versions/{version_id}", response_model=ContentVersionDetailResponse)
async def admin_get_version(
    version_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
) -> ContentVersionDetailResponse:
    return await get_content_version(db, version_id)


@admin_cms_depth_router.post("/versions/{version_id}/restore")
async def admin_restore_version(
    version_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
) -> dict[str, str]:
    return await restore_content_version(db, version_id, admin=admin)


# ---------------------------------------------------------------------------
# Content pages (LANDING / ARTICLE)
# ---------------------------------------------------------------------------


@admin_cms_depth_router.get("/pages", response_model=list[AdminContentPageResponse])
async def admin_list_pages(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
    kind: Annotated[str | None, Query(max_length=16)] = None,
    page_status: Annotated[str | None, Query(alias="status", max_length=16)] = None,
) -> list[AdminContentPageResponse]:
    return await list_admin_pages(db, kind=kind, status=page_status)


@admin_cms_depth_router.post(
    "/pages",
    response_model=AdminContentPageResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_page(
    payload: AdminContentPageCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
) -> AdminContentPageResponse:
    return await create_admin_page(db, payload, admin=admin)


@admin_cms_depth_router.get("/pages/{page_id}", response_model=AdminContentPageResponse)
async def admin_get_page(
    page_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
) -> AdminContentPageResponse:
    return await get_admin_page(db, page_id)


@admin_cms_depth_router.patch("/pages/{page_id}", response_model=AdminContentPageResponse)
async def admin_update_page(
    page_id: uuid.UUID,
    payload: AdminContentPageUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
) -> AdminContentPageResponse:
    return await update_admin_page(db, page_id, payload, admin=admin)


@admin_cms_depth_router.delete("/pages/{page_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_page(
    page_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
) -> None:
    await delete_admin_page(db, page_id, admin=admin)


@public_cms_depth_router.get("/articles", response_model=list[PublicContentPageSummary])
async def read_public_articles(
    db: Annotated[AsyncSession, Depends(get_db)],
) -> list[PublicContentPageSummary]:
    return await list_public_articles(db)


@public_cms_depth_router.get("/pages/{kind}/{slug}", response_model=PublicContentPageDetail)
async def read_public_page(
    kind: str,
    slug: str,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> PublicContentPageDetail:
    return await get_public_page(db, kind, slug)


# ---------------------------------------------------------------------------
# Redirects
# ---------------------------------------------------------------------------


@admin_cms_depth_router.get("/redirects", response_model=list[RedirectResponse])
async def admin_list_redirects(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
) -> list[RedirectResponse]:
    return await list_admin_redirects(db)


@admin_cms_depth_router.post(
    "/redirects",
    response_model=RedirectResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_redirect(
    payload: AdminRedirectCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
) -> RedirectResponse:
    return await create_admin_redirect(db, payload, admin=admin)


@admin_cms_depth_router.patch("/redirects/{redirect_id}", response_model=RedirectResponse)
async def admin_update_redirect(
    redirect_id: uuid.UUID,
    payload: AdminRedirectUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
) -> RedirectResponse:
    return await update_admin_redirect(db, redirect_id, payload, admin=admin)


@admin_cms_depth_router.delete("/redirects/{redirect_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_redirect(
    redirect_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
) -> None:
    await delete_admin_redirect(db, redirect_id, admin=admin)


@public_cms_depth_router.get("/redirects/resolve", response_model=PublicRedirectResolveResponse)
async def resolve_redirect(
    db: Annotated[AsyncSession, Depends(get_db)],
    path: Annotated[str, Query(min_length=1, max_length=300)],
) -> PublicRedirectResolveResponse:
    return await resolve_public_redirect(db, path)


# ---------------------------------------------------------------------------
# Media library
# ---------------------------------------------------------------------------


@admin_cms_depth_router.get("/media", response_model=list[MediaAssetResponse])
async def admin_list_media(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_CONTENT_OR_OPS_GUARD)],
    tag: Annotated[str | None, Query(max_length=40)] = None,
    search: Annotated[str | None, Query(max_length=120)] = None,
    content_type: Annotated[str | None, Query(alias="contentType", max_length=100)] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[MediaAssetResponse]:
    return await list_media_assets(
        db, tag=tag, search=search, content_type=content_type, limit=limit, offset=offset
    )


@admin_cms_depth_router.get("/media/{asset_id}", response_model=MediaAssetResponse)
async def admin_get_media(
    asset_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_CONTENT_OR_OPS_GUARD)],
) -> MediaAssetResponse:
    return await get_media_asset(db, asset_id)


@admin_cms_depth_router.patch("/media/{asset_id}", response_model=MediaAssetResponse)
async def admin_update_media(
    asset_id: uuid.UUID,
    payload: MediaAssetUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_OR_OPS_GUARD)],
) -> MediaAssetResponse:
    return await update_media_asset(db, asset_id, payload, admin=admin)


@admin_cms_depth_router.get("/media/{asset_id}/usage", response_model=MediaUsageResponse)
async def admin_get_media_usage(
    asset_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_CONTENT_OR_OPS_GUARD)],
) -> MediaUsageResponse:
    return await get_media_usage(db, asset_id)


@admin_cms_depth_router.delete("/media/{asset_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_media(
    asset_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_OR_OPS_GUARD)],
    storage: Annotated[MediaStorage, Depends(get_media_storage)],
) -> None:
    await delete_media_asset(db, asset_id, admin=admin, storage=storage)


# ---------------------------------------------------------------------------
# Brochure presets
# ---------------------------------------------------------------------------


@admin_cms_depth_router.get("/brochure-presets", response_model=list[BrochurePresetResponse])
async def admin_list_brochure_presets(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_CONTENT_OR_OPS_GUARD)],
) -> list[BrochurePresetResponse]:
    return await list_brochure_presets(db)


@admin_cms_depth_router.post(
    "/brochure-presets",
    response_model=BrochurePresetResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_brochure_preset(
    payload: BrochurePresetCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_OR_OPS_GUARD)],
) -> BrochurePresetResponse:
    return await create_brochure_preset(db, payload, admin=admin)


@admin_cms_depth_router.patch(
    "/brochure-presets/{preset_id}", response_model=BrochurePresetResponse
)
async def admin_update_brochure_preset(
    preset_id: uuid.UUID,
    payload: BrochurePresetUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_OR_OPS_GUARD)],
) -> BrochurePresetResponse:
    return await update_brochure_preset(db, preset_id, payload, admin=admin)


@admin_cms_depth_router.delete(
    "/brochure-presets/{preset_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def admin_delete_brochure_preset(
    preset_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_OR_OPS_GUARD)],
) -> None:
    await delete_brochure_preset(db, preset_id, admin=admin)
