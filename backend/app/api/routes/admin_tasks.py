"""Admin routes for internal staff tasks."""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import get_current_admin, require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.productivity import (
    StaffTaskCreateRequest,
    StaffTaskResponse,
    StaffTaskUpdateRequest,
    TaskAssigneeOption,
)
from app.services.staff_tasks import (
    create_task,
    delete_task,
    list_task_assignees,
    list_tasks,
    update_task,
)

admin_tasks_router = APIRouter(prefix="/admin/tasks", tags=["admin-tasks"])

_OPS_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER)


@admin_tasks_router.get("/assignees", response_model=list[TaskAssigneeOption])
async def admin_list_task_assignees(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> list[TaskAssigneeOption]:
    return await list_task_assignees(db)


@admin_tasks_router.get("", response_model=list[StaffTaskResponse])
async def admin_list_tasks(
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(get_current_admin)],
    scope: Literal["mine", "all"] = Query(default="mine"),
    status_filter: Annotated[Literal["open", "done"] | None, Query(alias="status")] = None,
) -> list[StaffTaskResponse]:
    return await list_tasks(db, admin=admin, scope=scope, status_filter=status_filter)


@admin_tasks_router.post("", response_model=StaffTaskResponse, status_code=status.HTTP_201_CREATED)
async def admin_create_task(
    payload: StaffTaskCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(get_current_admin)],
) -> StaffTaskResponse:
    return await create_task(db, payload, admin=admin)


@admin_tasks_router.patch("/{task_id}", response_model=StaffTaskResponse)
async def admin_update_task(
    task_id: uuid.UUID,
    payload: StaffTaskUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(get_current_admin)],
) -> StaffTaskResponse:
    return await update_task(db, task_id, payload, admin=admin)


@admin_tasks_router.delete("/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_task(
    task_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(get_current_admin)],
) -> Response:
    await delete_task(db, task_id, admin=admin)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
