"""Waiver texts (super admin), and signing by customers or on a staff member's device."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.api.deps.booking_access import BookingEmail, BookingToken
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.waiver import (
    BookingWaiversResponse,
    WaiverSignRequest,
    WaiverVersionResponse,
    WaiverWriteRequest,
)
from app.services.brochure.service import check_brochure_rate_limit
from app.services.waivers import (
    customer_sign,
    customer_waiver_pdf,
    customer_waivers,
    delete_waiver_draft,
    list_waivers,
    publish_waiver,
    retire_waiver,
    save_waiver_draft,
    staff_collect_signature,
    staff_waiver_pdf,
    staff_waivers,
)

admin_waivers_router = APIRouter(prefix="/admin", tags=["admin-waivers"])
public_waivers_router = APIRouter(prefix="/public/bookings", tags=["waivers"])

_OPS_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER)
_FIELD_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.TREK_LEADER)

Db = Annotated[AsyncSession, Depends(get_db)]
# No roles listed => Super Admin only.
SuperAdmin = Annotated[AdminUser, Depends(require_roles())]
FieldStaff = Annotated[AdminUser, Depends(_FIELD_GUARD)]


def _client_ip(request: Request) -> str | None:
    return request.client.host if request.client else None


def _pdf(data: bytes) -> Response:
    return Response(
        content=data,
        media_type="application/pdf",
        headers={
            "Content-Disposition": 'attachment; filename="signed-waiver.pdf"',
            "Cache-Control": "private, no-store",
        },
    )


@admin_waivers_router.get(
    "/waivers", response_model=list[WaiverVersionResponse], dependencies=[Depends(_OPS_GUARD)]
)
async def admin_list_waivers(db: Db) -> list[WaiverVersionResponse]:
    return await list_waivers(db)


@admin_waivers_router.post(
    "/waivers", response_model=WaiverVersionResponse, status_code=status.HTTP_201_CREATED
)
async def admin_create_waiver_draft(
    payload: WaiverWriteRequest, db: Db, admin: SuperAdmin
) -> WaiverVersionResponse:
    return await save_waiver_draft(db, payload, admin=admin)


@admin_waivers_router.put("/waivers/{waiver_id}", response_model=WaiverVersionResponse)
async def admin_update_waiver_draft(
    waiver_id: uuid.UUID, payload: WaiverWriteRequest, db: Db, admin: SuperAdmin
) -> WaiverVersionResponse:
    return await save_waiver_draft(db, payload, admin=admin, waiver_id=waiver_id)


@admin_waivers_router.delete("/waivers/{waiver_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_waiver_draft(waiver_id: uuid.UUID, db: Db, admin: SuperAdmin) -> None:
    await delete_waiver_draft(db, waiver_id, admin=admin)


@admin_waivers_router.post("/waivers/{waiver_id}/publish", response_model=WaiverVersionResponse)
async def admin_publish_waiver(
    waiver_id: uuid.UUID, db: Db, admin: SuperAdmin
) -> WaiverVersionResponse:
    return await publish_waiver(db, waiver_id, admin=admin)


@admin_waivers_router.post("/waivers/{waiver_id}/retire", response_model=WaiverVersionResponse)
async def admin_retire_waiver(
    waiver_id: uuid.UUID, db: Db, admin: SuperAdmin
) -> WaiverVersionResponse:
    return await retire_waiver(db, waiver_id, admin=admin)


@admin_waivers_router.get("/bookings/{booking_id}/waivers", response_model=BookingWaiversResponse)
async def admin_booking_waivers(
    booking_id: uuid.UUID, db: Db, admin: FieldStaff
) -> BookingWaiversResponse:
    return await staff_waivers(db, booking_id, admin=admin)


@admin_waivers_router.post(
    "/bookings/{booking_id}/travelers/{traveler_id}/waiver", response_model=BookingWaiversResponse
)
async def admin_collect_signature(
    booking_id: uuid.UUID,
    traveler_id: uuid.UUID,
    payload: WaiverSignRequest,
    db: Db,
    admin: FieldStaff,
) -> BookingWaiversResponse:
    """The traveller, or a minor's guardian, signs on the staff member's device."""
    return await staff_collect_signature(db, booking_id, traveler_id, payload, admin=admin)


@admin_waivers_router.get("/bookings/{booking_id}/travelers/{traveler_id}/waiver.pdf")
async def admin_waiver_pdf(
    booking_id: uuid.UUID, traveler_id: uuid.UUID, db: Db, admin: FieldStaff
) -> Response:
    return _pdf(await staff_waiver_pdf(db, booking_id, traveler_id, admin=admin))


@public_waivers_router.get("/{public_reference}/waivers", response_model=BookingWaiversResponse)
async def booking_waivers(
    public_reference: str, db: Db, email: BookingEmail = None, token: BookingToken = None
) -> BookingWaiversResponse:
    """The waiver to read and who still has to sign it."""
    return await customer_waivers(db, public_reference.strip().upper(), email=email, token=token)


@public_waivers_router.post(
    "/{public_reference}/travelers/{traveler_id}/waiver", response_model=BookingWaiversResponse
)
async def sign_waiver(
    public_reference: str,
    traveler_id: uuid.UUID,
    payload: WaiverSignRequest,
    request: Request,
    db: Db,
    email: BookingEmail = None,
    token: BookingToken = None,
) -> BookingWaiversResponse:
    return await customer_sign(
        db,
        public_reference.strip().upper(),
        traveler_id,
        payload,
        email=email,
        token=token,
        client_ip=_client_ip(request),
    )


@public_waivers_router.get("/{public_reference}/travelers/{traveler_id}/waiver.pdf")
async def signed_waiver_pdf(
    public_reference: str,
    traveler_id: uuid.UUID,
    request: Request,
    db: Db,
    email: BookingEmail = None,
    token: BookingToken = None,
) -> Response:
    check_brochure_rate_limit(f"ip:{_client_ip(request) or 'unknown'}")
    return _pdf(
        await customer_waiver_pdf(
            db, public_reference.strip().upper(), traveler_id, email=email, token=token
        )
    )
