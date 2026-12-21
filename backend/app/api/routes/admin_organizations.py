import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.admin_cms import AdminBookingSummaryResponse
from app.schemas.organizations import (
    BookingCoordinatorRequest,
    OrganizationCreateRequest,
    OrganizationDetail,
    OrganizationLinkRequest,
    OrganizationNoteCreateRequest,
    OrganizationSummary,
    OrganizationTimelineEvent,
    OrganizationUpdateRequest,
)
from app.services.admin_cms import _reload_booking_for_summary, _to_admin_booking_summary
from app.services.organizations import (
    add_organization_note,
    create_organization,
    get_organization,
    link_lead,
    link_quotation,
    list_organizations,
    organization_timeline,
    suggest_organizations,
    update_booking_coordinator,
    update_organization,
)

admin_organizations_router = APIRouter(prefix="/admin", tags=["admin-organizations"])

# Sales and operations manage clients; finance reads them for collections. Trek leaders
# and content managers do not see client records.
_READ_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.FINANCE_MANAGER)
_WRITE_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER)

Kind = Literal["COLLEGE", "COMPANY"]


@admin_organizations_router.get("/organizations", response_model=list[OrganizationSummary])
async def admin_list_organizations(
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_READ_GUARD)],
    q: Annotated[str | None, Query(max_length=150)] = None,
    kind: Kind | None = None,
) -> list[OrganizationSummary]:
    response.headers["Cache-Control"] = "no-store"
    return await list_organizations(db, query=q, kind=kind)


@admin_organizations_router.get("/organizations/suggest", response_model=list[OrganizationSummary])
async def admin_suggest_organizations(
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_READ_GUARD)],
    name: Annotated[str, Query(min_length=2, max_length=150)],
    kind: Kind,
    city: Annotated[str | None, Query(max_length=80)] = None,
) -> list[OrganizationSummary]:
    response.headers["Cache-Control"] = "no-store"
    return await suggest_organizations(db, name, kind, city)


@admin_organizations_router.post(
    "/organizations", response_model=OrganizationSummary, status_code=status.HTTP_201_CREATED
)
async def admin_create_organization(
    payload: OrganizationCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_WRITE_GUARD)],
) -> OrganizationSummary:
    return await create_organization(db, payload, admin=admin)


@admin_organizations_router.get("/organizations/{org_id}", response_model=OrganizationDetail)
async def admin_get_organization(
    org_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_READ_GUARD)],
) -> OrganizationDetail:
    response.headers["Cache-Control"] = "no-store"
    return await get_organization(db, org_id)


@admin_organizations_router.patch("/organizations/{org_id}", response_model=OrganizationDetail)
async def admin_update_organization(
    org_id: uuid.UUID,
    payload: OrganizationUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_WRITE_GUARD)],
) -> OrganizationDetail:
    return await update_organization(db, org_id, payload, admin=admin)


@admin_organizations_router.put(
    "/leads/{lead_id}/organization", status_code=status.HTTP_204_NO_CONTENT
)
async def admin_link_lead_organization(
    lead_id: uuid.UUID,
    payload: OrganizationLinkRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_WRITE_GUARD)],
) -> Response:
    await link_lead(db, lead_id, payload.organization_id, admin=admin)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@admin_organizations_router.put(
    "/quotations/{quotation_id}/organization", status_code=status.HTTP_204_NO_CONTENT
)
async def admin_link_quotation_organization(
    quotation_id: uuid.UUID,
    payload: OrganizationLinkRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_WRITE_GUARD)],
) -> Response:
    await link_quotation(db, quotation_id, payload.organization_id, admin=admin)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@admin_organizations_router.patch(
    "/bookings/{booking_id}/coordinator", response_model=AdminBookingSummaryResponse
)
async def admin_update_booking_coordinator(
    booking_id: uuid.UUID,
    payload: BookingCoordinatorRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_WRITE_GUARD)],
) -> AdminBookingSummaryResponse:
    await update_booking_coordinator(db, booking_id, payload, admin=admin)
    return _to_admin_booking_summary(await _reload_booking_for_summary(db, booking_id))


@admin_organizations_router.get(
    "/organizations/{org_id}/timeline", response_model=list[OrganizationTimelineEvent]
)
async def admin_organization_timeline(
    org_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_READ_GUARD)],
) -> list[OrganizationTimelineEvent]:
    response.headers["Cache-Control"] = "no-store"
    return await organization_timeline(db, org_id)


@admin_organizations_router.post(
    "/organizations/{org_id}/notes",
    response_model=OrganizationTimelineEvent,
    status_code=status.HTTP_201_CREATED,
)
async def admin_add_organization_note(
    org_id: uuid.UUID,
    payload: OrganizationNoteCreateRequest,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_WRITE_GUARD)],
) -> OrganizationTimelineEvent:
    response.headers["Cache-Control"] = "no-store"
    return await add_organization_note(db, org_id, payload, admin=admin)
