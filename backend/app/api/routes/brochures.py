"""Brochure PDF endpoints: public live-data downloads and the admin customizer studio."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, Request, status
from fastapi.responses import HTMLResponse, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.brochure import (
    AdminBrochureRequest,
    BrochureCheckResponse,
    BrochureDraftResponse,
    BrochureDraftSaveRequest,
    BrochureDraftUpdateRequest,
    BrochureLinkCreatedResponse,
    BrochureLinkCreateRequest,
    BrochureLinkResponse,
    BrochureLinkTokenRequest,
    BrochureTemplate,
    PublicBrochureLinkResponse,
)
from app.schemas.brochure_analytics import BrochureDownloadSource
from app.services.brochure.service import (
    admin_brochure_pdf,
    admin_brochure_preview_html,
    check_admin_brochure,
    check_brochure_rate_limit,
    public_brochure_with_trip_id,
)
from app.services.brochure_analytics import (
    TRIP_DESIGN_EDITION,
    record_public_brochure_download,
)
from app.services.brochure_drafts import create_draft, delete_draft, list_drafts, update_draft
from app.services.brochure_links import (
    create_link,
    link_pdf,
    list_links,
    open_link,
    revoke_link,
)

public_brochure_links_router = APIRouter(prefix="/brochure-links", tags=["brochures"])
public_brochure_router = APIRouter(prefix="/public", tags=["brochures"])
admin_brochure_router = APIRouter(prefix="/admin", tags=["brochures"])

_BROCHURE_GUARD = require_roles(AdminRoleSlug.CONTENT_MANAGER, AdminRoleSlug.OPERATIONS_MANAGER)

_PDF_RESPONSES: dict[int | str, dict] = {
    200: {"content": {"application/pdf": {}}, "description": "Brochure PDF."}
}

# The preview is rendered in a sandboxed iframe; this policy also covers direct navigation.
_PREVIEW_CSP = (
    "default-src 'none'; img-src https: data:; font-src data:; "
    "style-src 'unsafe-inline'; frame-ancestors 'none'; sandbox"
)


def _pdf_response(pdf: bytes, filename: str, *, cache_control: str) -> Response:
    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": cache_control,
            "X-Content-Type-Options": "nosniff",
        },
    )


@public_brochure_router.get(
    "/trips/{slug}/brochure.pdf", response_class=Response, responses=_PDF_RESPONSES
)
async def download_public_brochure(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    slug: Annotated[str, Path(max_length=160)],
    template: Annotated[BrochureTemplate | None, Query()] = None,
    source: Annotated[BrochureDownloadSource, Query()] = "direct",
) -> Response:
    """Render a published trip's brochure from live catalog data (rate-limited per client IP).

    Uses the trip's saved theme unless `template` names another one. Hidden and unpublished
    trips return 404. Successful PDF responses (including render-cache hits) increment a
    daily aggregate counter; browser-cache hits within 5 minutes do not reach the server.
    """
    check_brochure_rate_limit(f"ip:{request.client.host if request.client else 'unknown'}")
    pdf, filename, trip_id = await public_brochure_with_trip_id(db, slug, template)
    # Count only after the PDF is ready and right before returning it; never blocks downloads.
    edition = template.upper() if template is not None else TRIP_DESIGN_EDITION
    await record_public_brochure_download(db, trip_id=trip_id, edition=edition, source=source)
    # Availability changes as seats sell, so shared caches may only hold it briefly.
    return _pdf_response(pdf, filename, cache_control="public, max-age=300")


@admin_brochure_router.post(
    "/trips/{trip_id}/brochure.pdf", response_class=Response, responses=_PDF_RESPONSES
)
async def download_admin_brochure(
    trip_id: uuid.UUID,
    payload: AdminBrochureRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BROCHURE_GUARD)],
) -> Response:
    """Render a customized brochure or quote; overrides are not persisted."""
    check_brochure_rate_limit(f"admin:{admin.id}")
    pdf, filename, _trip = await admin_brochure_pdf(db, trip_id, payload)
    return _pdf_response(pdf, filename, cache_control="no-store")


@admin_brochure_router.post(
    "/trips/{slug}/custom-brochure.pdf", response_class=Response, responses=_PDF_RESPONSES
)
async def download_custom_brochure(
    slug: Annotated[str, Path(max_length=160)],
    payload: AdminBrochureRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BROCHURE_GUARD)],
) -> Response:
    """Personalised client quote by trip slug (client name, group size, price, validity).

    Works for draft and hidden trips; nothing in the payload is persisted.
    """
    check_brochure_rate_limit(f"admin:{admin.id}")
    pdf, filename, _trip = await admin_brochure_pdf(db, slug, payload)
    return _pdf_response(pdf, filename, cache_control="no-store")


@admin_brochure_router.post("/trips/{trip_id}/brochure/preview", response_class=HTMLResponse)
async def preview_admin_brochure(
    trip_id: uuid.UUID,
    payload: AdminBrochureRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_BROCHURE_GUARD)],
) -> HTMLResponse:
    """Return the brochure as standalone HTML for the studio's live preview pane."""
    html = await admin_brochure_preview_html(db, trip_id, payload)
    return HTMLResponse(
        content=html,
        headers={
            "Content-Security-Policy": _PREVIEW_CSP,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@admin_brochure_router.post(
    "/trips/{trip_id}/brochure/check", response_model=BrochureCheckResponse
)
async def check_admin_brochure_route(
    trip_id: uuid.UUID,
    payload: AdminBrochureRequest,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_BROCHURE_GUARD)],
) -> BrochureCheckResponse:
    """Run preflight quality checks for the brochure without fetching images or rendering a PDF."""
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return await check_admin_brochure(db, trip_id, payload)


@admin_brochure_router.get(
    "/trips/{trip_id}/brochure-drafts", response_model=list[BrochureDraftResponse]
)
async def admin_list_brochure_drafts(
    trip_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_BROCHURE_GUARD)],
) -> list[BrochureDraftResponse]:
    return await list_drafts(db, trip_id)


@admin_brochure_router.post(
    "/trips/{trip_id}/brochure-drafts",
    response_model=BrochureDraftResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_brochure_draft(
    trip_id: uuid.UUID,
    payload: BrochureDraftSaveRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BROCHURE_GUARD)],
) -> BrochureDraftResponse:
    return await create_draft(db, trip_id, payload, admin=admin)


@admin_brochure_router.put(
    "/trips/{trip_id}/brochure-drafts/{draft_id}", response_model=BrochureDraftResponse
)
async def admin_update_brochure_draft(
    trip_id: uuid.UUID,
    draft_id: uuid.UUID,
    payload: BrochureDraftUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BROCHURE_GUARD)],
) -> BrochureDraftResponse:
    return await update_draft(db, trip_id, draft_id, payload, admin=admin)


@admin_brochure_router.delete(
    "/trips/{trip_id}/brochure-drafts/{draft_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def admin_delete_brochure_draft(
    trip_id: uuid.UUID,
    draft_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BROCHURE_GUARD)],
) -> None:
    await delete_draft(db, trip_id, draft_id, admin=admin)


@admin_brochure_router.get(
    "/trips/{trip_id}/brochure-links", response_model=list[BrochureLinkResponse]
)
async def admin_list_brochure_links(
    trip_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_BROCHURE_GUARD)],
) -> list[BrochureLinkResponse]:
    return await list_links(db, trip_id)


@admin_brochure_router.post(
    "/trips/{trip_id}/brochure-links",
    response_model=BrochureLinkCreatedResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_brochure_link(
    trip_id: uuid.UUID,
    payload: BrochureLinkCreateRequest,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BROCHURE_GUARD)],
) -> BrochureLinkCreatedResponse:
    """Freeze this brochure as a PDF and return its private link. The link is shown only once."""
    check_brochure_rate_limit(f"admin:{admin.id}")
    response.headers["Cache-Control"] = "no-store"
    return await create_link(db, trip_id, payload, admin=admin)


@admin_brochure_router.delete(
    "/trips/{trip_id}/brochure-links/{link_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def admin_revoke_brochure_link(
    trip_id: uuid.UUID,
    link_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BROCHURE_GUARD)],
) -> None:
    await revoke_link(db, trip_id, link_id, admin=admin)


@public_brochure_links_router.post("/open", response_model=PublicBrochureLinkResponse)
async def public_open_brochure_link(
    request: Request,
    response: Response,
    payload: BrochureLinkTokenRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> PublicBrochureLinkResponse:
    """The token travels only in the body, never in a URL."""
    response.headers["Cache-Control"] = "no-store"
    return await open_link(
        db, payload.token, client_ip=request.client.host if request.client else None
    )


@public_brochure_links_router.post("/pdf", response_class=Response, responses=_PDF_RESPONSES)
async def public_brochure_link_pdf(
    request: Request,
    payload: BrochureLinkTokenRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Response:
    pdf, filename = await link_pdf(
        db, payload.token, client_ip=request.client.host if request.client else None
    )
    return _pdf_response(pdf, filename, cache_control="private, no-store")
