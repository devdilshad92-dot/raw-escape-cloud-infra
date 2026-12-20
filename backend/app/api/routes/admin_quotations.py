import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.quotations import (
    QuotationAnalyticsResponse,
    QuotationCreateRequest,
    QuotationEventResponse,
    QuotationResponse,
    QuotationShareResponse,
    QuotationStatusUpdateRequest,
    QuotationUpdateRequest,
)
from app.services.brochure.service import check_brochure_rate_limit
from app.services.quotation_analytics import quotation_analytics
from app.services.quotation_documents import quotation_pdf_for
from app.services.quotation_links import list_events, share_quotation, unshare_quotation
from app.services.quotations import (
    create_quotation,
    get_quotation,
    list_quotations,
    revise_quotation,
    transition_quotation_status,
    update_quotation,
)

admin_quotations_router = APIRouter(prefix="/admin/quotations", tags=["admin-quotations"])

_OPS_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER)
QuotationStatusFilter = Literal["DRAFT", "SENT", "ACCEPTED", "DECLINED"]


@admin_quotations_router.post(
    "", response_model=QuotationResponse, status_code=status.HTTP_201_CREATED
)
async def admin_create_quotation(
    payload: QuotationCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> QuotationResponse:
    return await create_quotation(db, payload, admin=admin)


@admin_quotations_router.get("", response_model=list[QuotationResponse])
async def admin_list_quotations(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
    lead_id: Annotated[uuid.UUID | None, Query(alias="leadId")] = None,
    status_filter: Annotated[QuotationStatusFilter | None, Query(alias="status")] = None,
) -> list[QuotationResponse]:
    return await list_quotations(db, lead_id=lead_id, status=status_filter)


@admin_quotations_router.get("/analytics", response_model=QuotationAnalyticsResponse)
async def admin_quotation_analytics(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
    days: Annotated[int, Query(ge=1, le=730)] = 90,
) -> QuotationAnalyticsResponse:
    return await quotation_analytics(db, days=days)


@admin_quotations_router.get("/{quotation_id}", response_model=QuotationResponse)
async def admin_get_quotation(
    quotation_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> QuotationResponse:
    return await get_quotation(db, quotation_id)


@admin_quotations_router.patch("/{quotation_id}", response_model=QuotationResponse)
async def admin_update_quotation(
    quotation_id: uuid.UUID,
    payload: QuotationUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> QuotationResponse:
    return await update_quotation(db, quotation_id, payload, admin=admin)


@admin_quotations_router.post("/{quotation_id}/status", response_model=QuotationResponse)
async def admin_transition_quotation_status(
    quotation_id: uuid.UUID,
    payload: QuotationStatusUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> QuotationResponse:
    return await transition_quotation_status(db, quotation_id, payload, admin=admin)


@admin_quotations_router.post("/{quotation_id}/revise", response_model=QuotationResponse)
async def admin_revise_quotation(
    quotation_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> QuotationResponse:
    return await revise_quotation(db, quotation_id, admin=admin)


@admin_quotations_router.post("/{quotation_id}/share", response_model=QuotationShareResponse)
async def admin_share_quotation(
    quotation_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> QuotationShareResponse:
    return await share_quotation(db, quotation_id, admin=admin)


@admin_quotations_router.post(
    "/{quotation_id}/unshare", status_code=status.HTTP_204_NO_CONTENT
)
async def admin_unshare_quotation(
    quotation_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> None:
    await unshare_quotation(db, quotation_id, admin=admin)


@admin_quotations_router.get(
    "/{quotation_id}/events", response_model=list[QuotationEventResponse]
)
async def admin_quotation_events(
    quotation_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> list[QuotationEventResponse]:
    return await list_events(db, quotation_id)


@admin_quotations_router.get("/{quotation_id}/quotation.pdf")
async def admin_get_quotation_pdf(
    quotation_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
    revision: Annotated[int | None, Query(ge=1)] = None,
) -> Response:
    """The issued PDF exactly as sent, or a live rendering while the quotation is a draft."""
    check_brochure_rate_limit(str(admin.id))
    pdf_bytes, reference, number = await quotation_pdf_for(db, quotation_id, revision)
    suffix = f"-r{number}" if number > 1 else ""
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="quotation-{reference}{suffix}.pdf"',
            "Cache-Control": "private, no-store",
        },
    )
