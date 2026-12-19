"""Customer portal and change-request API routes."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.core.exceptions import UnauthorizedError
from app.core.security import decode_portal_session_token
from app.models import AdminRoleSlug, AdminUser
from app.schemas.portal import (
    AdminChangeRequestResponse,
    AdminChangeRequestUpdateRequest,
    ChangeRequestCreateRequest,
    ChangeRequestKindValue,
    ChangeRequestResponse,
    ChangeRequestStatusValue,
    PortalSessionRequest,
    PortalSessionResponse,
    PortalTripSummary,
)
from app.services.customer_portal import (
    create_change_request,
    create_portal_session,
    list_admin_change_requests,
    list_customer_change_requests,
    list_portal_trips,
    update_admin_change_request,
)

public_portal_router = APIRouter(prefix="/public/portal", tags=["customer-portal"])
admin_change_requests_router = APIRouter(
    prefix="/admin/change-requests", tags=["customer-portal"]
)

_OPS_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER)


def _require_portal_session(
    authorization: Annotated[str | None, Header(alias="Authorization")] = None,
) -> dict[str, str]:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise UnauthorizedError("Portal session token is required.")
    raw = authorization.split(" ", 1)[1].strip()
    if not raw:
        raise UnauthorizedError("Portal session token is required.")
    payload = decode_portal_session_token(raw)
    return {
        "email": str(payload["email"]),
        "phone": str(payload["phone"]),
        "reference": str(payload["sub"]),
    }


@public_portal_router.post("/sessions", response_model=PortalSessionResponse)
async def open_portal_session(
    payload: PortalSessionRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> PortalSessionResponse:
    client_ip = request.client.host if request.client else None
    return await create_portal_session(db, payload, client_ip=client_ip)


@public_portal_router.get("/trips", response_model=list[PortalTripSummary])
async def read_portal_trips(
    db: Annotated[AsyncSession, Depends(get_db)],
    session: Annotated[dict[str, str], Depends(_require_portal_session)],
) -> list[PortalTripSummary]:
    return await list_portal_trips(
        db,
        session_email=session["email"],
        session_phone=session["phone"],
    )


@public_portal_router.post(
    "/bookings/{public_reference}/change-requests",
    response_model=ChangeRequestResponse,
    status_code=status.HTTP_201_CREATED,
)
async def submit_change_request(
    public_reference: str,
    payload: ChangeRequestCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    session: Annotated[dict[str, str], Depends(_require_portal_session)],
) -> ChangeRequestResponse:
    return await create_change_request(
        db,
        public_reference=public_reference,
        payload=payload,
        session_email=session["email"],
        session_phone=session["phone"],
    )


@public_portal_router.get(
    "/bookings/{public_reference}/change-requests",
    response_model=list[ChangeRequestResponse],
)
async def read_customer_change_requests(
    public_reference: str,
    db: Annotated[AsyncSession, Depends(get_db)],
    session: Annotated[dict[str, str], Depends(_require_portal_session)],
) -> list[ChangeRequestResponse]:
    return await list_customer_change_requests(
        db,
        public_reference=public_reference,
        session_email=session["email"],
        session_phone=session["phone"],
    )


@admin_change_requests_router.get("", response_model=list[AdminChangeRequestResponse])
async def admin_list_change_requests(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
    request_status: Annotated[ChangeRequestStatusValue | None, Query(alias="status")] = None,
    kind: ChangeRequestKindValue | None = None,
    booking_id: Annotated[uuid.UUID | None, Query(alias="bookingId")] = None,
) -> list[AdminChangeRequestResponse]:
    return await list_admin_change_requests(
        db, status=request_status, kind=kind, booking_id=booking_id
    )


@admin_change_requests_router.patch(
    "/{request_id}", response_model=AdminChangeRequestResponse
)
async def admin_update_change_request(
    request_id: uuid.UUID,
    payload: AdminChangeRequestUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> AdminChangeRequestResponse:
    return await update_admin_change_request(db, request_id, payload, admin=admin)
