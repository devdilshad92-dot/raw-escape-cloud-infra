import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.admin_cms import AdminBookingSummaryResponse
from app.schemas.substitutions import TravelerSubstituteRequest, TravelerSubstitutionResponse
from app.services.admin_cms import _reload_booking_for_summary, _to_admin_booking_summary
from app.services.substitutions import list_substitutions, substitute_traveler

admin_substitutions_router = APIRouter(prefix="/admin/bookings", tags=["admin-substitutions"])

# Same people who edit rosters: operations (and the super admin through require_roles).
_OPS_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER)


@admin_substitutions_router.post(
    "/{booking_id}/travelers/{traveler_id}/substitute",
    response_model=AdminBookingSummaryResponse,
)
async def admin_substitute_traveler(
    booking_id: uuid.UUID,
    traveler_id: uuid.UUID,
    payload: TravelerSubstituteRequest,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> AdminBookingSummaryResponse:
    response.headers["Cache-Control"] = "no-store"
    await substitute_traveler(db, booking_id, traveler_id, payload, admin=admin)
    return _to_admin_booking_summary(await _reload_booking_for_summary(db, booking_id))


@admin_substitutions_router.get(
    "/{booking_id}/substitutions",
    response_model=list[TravelerSubstitutionResponse],
)
async def admin_list_substitutions(
    booking_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> list[TravelerSubstitutionResponse]:
    response.headers["Cache-Control"] = "no-store"
    return await list_substitutions(db, booking_id, admin=admin)
