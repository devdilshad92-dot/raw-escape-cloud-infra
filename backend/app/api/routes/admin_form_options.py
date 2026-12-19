"""Admin endpoints for editable trek-form dropdown option lists."""

from typing import Annotated

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser, FormOptionGroup
from app.schemas.form_option import (
    FormOptionAddRequest,
    FormOptionItemResponse,
    FormOptionReplaceRequest,
    FormOptionsAllResponse,
)
from app.services.form_options import (
    add_form_option,
    list_all_form_options,
    replace_form_options,
)

admin_form_options_router = APIRouter(prefix="/admin", tags=["admin-form-options"])

_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.CONTENT_MANAGER)

Db = Annotated[AsyncSession, Depends(get_db)]
EditorAdmin = Annotated[AdminUser, Depends(_GUARD)]


@admin_form_options_router.get("/form-options", response_model=FormOptionsAllResponse)
async def admin_list_form_options(db: Db, _admin: EditorAdmin) -> FormOptionsAllResponse:
    return await list_all_form_options(db)


@admin_form_options_router.post(
    "/form-options/{group}",
    response_model=FormOptionItemResponse,
    status_code=status.HTTP_200_OK,
)
async def admin_add_form_option(
    group: FormOptionGroup,
    payload: FormOptionAddRequest,
    response: Response,
    db: Db,
    admin: EditorAdmin,
) -> FormOptionItemResponse:
    item, created = await add_form_option(db, group, payload.label, admin=admin)
    if created:
        response.status_code = status.HTTP_201_CREATED
    return item


@admin_form_options_router.put(
    "/form-options/{group}",
    response_model=list[FormOptionItemResponse],
)
async def admin_replace_form_options(
    group: FormOptionGroup,
    payload: FormOptionReplaceRequest,
    db: Db,
    admin: EditorAdmin,
) -> list[FormOptionItemResponse]:
    return await replace_form_options(db, group, payload, admin=admin)
