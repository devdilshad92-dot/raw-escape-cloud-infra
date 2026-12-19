"""Admin endpoints for reusable trek-form starter templates."""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.trek_template import (
    TrekTemplateDetailResponse,
    TrekTemplateFromTripRequest,
    TrekTemplateSummaryResponse,
    TrekTemplateWriteRequest,
)
from app.services.trek_templates import (
    archive_trek_template,
    create_trek_template,
    create_trek_template_from_trip,
    get_trek_template,
    list_trek_templates,
    restore_trek_template,
    update_trek_template,
)

admin_trek_templates_router = APIRouter(prefix="/admin", tags=["admin-trek-templates"])

_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.CONTENT_MANAGER)

Db = Annotated[AsyncSession, Depends(get_db)]
EditorAdmin = Annotated[AdminUser, Depends(_GUARD)]


@admin_trek_templates_router.get(
    "/trek-templates", response_model=list[TrekTemplateSummaryResponse]
)
async def admin_list_trek_templates(
    db: Db,
    _admin: EditorAdmin,
    archived: Literal["active", "archived", "all"] = "active",
) -> list[TrekTemplateSummaryResponse]:
    return await list_trek_templates(db, archived=archived)


@admin_trek_templates_router.post(
    "/trek-templates",
    response_model=TrekTemplateDetailResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_trek_template(
    payload: TrekTemplateWriteRequest, db: Db, admin: EditorAdmin
) -> TrekTemplateDetailResponse:
    return await create_trek_template(db, payload, admin=admin)


# Registered before /{template_id} so /from-trip/{trip_id} is never swallowed.
@admin_trek_templates_router.post(
    "/trek-templates/from-trip/{trip_id}",
    response_model=TrekTemplateDetailResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_trek_template_from_trip(
    trip_id: uuid.UUID,
    payload: TrekTemplateFromTripRequest,
    db: Db,
    admin: EditorAdmin,
) -> TrekTemplateDetailResponse:
    return await create_trek_template_from_trip(db, trip_id, payload, admin=admin)


@admin_trek_templates_router.get(
    "/trek-templates/{template_id}", response_model=TrekTemplateDetailResponse
)
async def admin_get_trek_template(
    template_id: uuid.UUID, db: Db, _admin: EditorAdmin
) -> TrekTemplateDetailResponse:
    return await get_trek_template(db, template_id)


@admin_trek_templates_router.put(
    "/trek-templates/{template_id}", response_model=TrekTemplateDetailResponse
)
async def admin_update_trek_template(
    template_id: uuid.UUID,
    payload: TrekTemplateWriteRequest,
    db: Db,
    admin: EditorAdmin,
) -> TrekTemplateDetailResponse:
    return await update_trek_template(db, template_id, payload, admin=admin)


@admin_trek_templates_router.post(
    "/trek-templates/{template_id}/archive", response_model=TrekTemplateDetailResponse
)
async def admin_archive_trek_template(
    template_id: uuid.UUID, db: Db, admin: EditorAdmin
) -> TrekTemplateDetailResponse:
    return await archive_trek_template(db, template_id, admin=admin)


@admin_trek_templates_router.post(
    "/trek-templates/{template_id}/restore", response_model=TrekTemplateDetailResponse
)
async def admin_restore_trek_template(
    template_id: uuid.UUID, db: Db, admin: EditorAdmin
) -> TrekTemplateDetailResponse:
    return await restore_trek_template(db, template_id, admin=admin)
