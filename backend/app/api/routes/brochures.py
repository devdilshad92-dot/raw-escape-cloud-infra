"""Brochure PDF endpoints: public live-data downloads and the admin customizer studio."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, Request
from fastapi.responses import HTMLResponse, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.brochure import AdminBrochureRequest, BrochureCheckResponse, BrochureTemplate
from app.services.brochure.service import (
    admin_brochure_pdf,
    admin_brochure_preview_html,
    check_admin_brochure,
    check_brochure_rate_limit,
    public_brochure_pdf,
)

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
) -> Response:
    """Render a published trip's brochure from live catalog data (rate-limited per client IP).

    Uses the trip's saved theme unless `template` names another one. Hidden and unpublished
    trips return 404.
    """
    check_brochure_rate_limit(f"ip:{request.client.host if request.client else 'unknown'}")
    pdf, filename = await public_brochure_pdf(db, slug, template)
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
