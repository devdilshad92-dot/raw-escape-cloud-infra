"""Travel handbook downloads for the booking holder and for operations staff."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Request
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.api.deps.booking_access import BookingEmail, BookingToken
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.services.brochure.service import check_brochure_rate_limit
from app.services.handbooks import admin_handbook, customer_handbook

public_handbooks_router = APIRouter(prefix="/public", tags=["handbooks"])
admin_handbooks_router = APIRouter(prefix="/admin", tags=["handbooks"])

_PDF_RESPONSES: dict[int | str, dict] = {
    200: {"content": {"application/pdf": {}}, "description": "Travel handbook PDF."}
}


def _pdf(pdf: bytes, filename: str) -> Response:
    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@public_handbooks_router.get(
    "/bookings/{public_reference}/handbook.pdf", response_class=Response, responses=_PDF_RESPONSES
)
async def download_booking_handbook(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    public_reference: Annotated[str, Path(max_length=40)],
    email: BookingEmail = None,
    token: BookingToken = None,
) -> Response:
    check_brochure_rate_limit(f"ip:{request.client.host if request.client else 'unknown'}")
    return _pdf(*await customer_handbook(db, public_reference, email=email, lookup_token=token))


@admin_handbooks_router.get(
    "/bookings/{booking_id}/handbook.pdf", response_class=Response, responses=_PDF_RESPONSES
)
async def admin_download_handbook(
    booking_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(require_roles(AdminRoleSlug.OPERATIONS_MANAGER))],
) -> Response:
    check_brochure_rate_limit(f"admin:{admin.id}")
    return _pdf(*await admin_handbook(db, booking_id))
