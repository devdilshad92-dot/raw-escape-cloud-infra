"""Internal staff task service with leader scoping, notifications, and audit logging."""

import uuid
from datetime import UTC, datetime
from typing import Literal

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ForbiddenError, NotFoundError
from app.models import (
    AdminRole,
    AdminRoleSlug,
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    StaffTask,
    StaffTaskStatus,
)
from app.schemas.productivity import (
    StaffTaskCreateRequest,
    StaffTaskResponse,
    StaffTaskUpdateRequest,
    TaskAssigneeOption,
)
from app.services.batch_access import ensure_batch_access
from app.services.notifications import notify

_TASK_MANAGER_ROLES = {
    AdminRoleSlug.SUPER_ADMIN.value,
    AdminRoleSlug.OPERATIONS_MANAGER.value,
}


def _is_task_manager(admin: AdminUser) -> bool:
    return admin.role.slug in _TASK_MANAGER_ROLES


async def _validate_linked_entities(
    db: AsyncSession,
    *,
    admin: AdminUser,
    batch_id: uuid.UUID | None,
    booking_id: uuid.UUID | None,
) -> None:
    if batch_id is not None:
        batch = await db.get(Batch, batch_id)
        if batch is None:
            raise NotFoundError("Batch was not found.")
        await ensure_batch_access(db, admin, batch.id, message="Batch was not found.")
    if booking_id is not None:
        booking = await db.get(Booking, booking_id)
        if booking is None:
            raise NotFoundError("Booking was not found.")
        await ensure_batch_access(db, admin, booking.batch_id, message="Booking was not found.")


async def _load_active_assignee(db: AsyncSession, assignee_id: uuid.UUID) -> AdminUser:
    user = await db.get(AdminUser, assignee_id)
    if user is None or not user.is_active:
        raise NotFoundError("Assignee was not found or is suspended.")
    return user


async def _map_tasks(db: AsyncSession, tasks: list[StaffTask]) -> list[StaffTaskResponse]:
    admin_ids: set[uuid.UUID] = set()
    for t in tasks:
        if t.assignee_admin_id:
            admin_ids.add(t.assignee_admin_id)
        if t.created_by_admin_id:
            admin_ids.add(t.created_by_admin_id)
    names: dict[uuid.UUID, str] = {}
    if admin_ids:
        rows = (
            await db.execute(
                select(AdminUser.id, AdminUser.full_name).where(AdminUser.id.in_(admin_ids))
            )
        ).all()
        names = {aid: name for aid, name in rows}

    return [
        StaffTaskResponse(
            id=t.id,
            title=t.title,
            details=t.details,
            status=t.status,
            priority=t.priority,
            due_date=t.due_date,
            assignee_admin_id=t.assignee_admin_id,
            assignee_name=names.get(t.assignee_admin_id) if t.assignee_admin_id else None,
            created_by_admin_id=t.created_by_admin_id,
            created_by_name=names.get(t.created_by_admin_id) if t.created_by_admin_id else None,
            batch_id=t.batch_id,
            booking_id=t.booking_id,
            completed_at=t.completed_at,
            created_at=t.created_at,
            updated_at=t.updated_at,
        )
        for t in tasks
    ]


async def list_task_assignees(db: AsyncSession) -> list[TaskAssigneeOption]:
    rows = (
        await db.execute(
            select(AdminUser.id, AdminUser.full_name, AdminRole.slug)
            .join(AdminRole, AdminUser.role_id == AdminRole.id)
            .where(AdminUser.is_active.is_(True))
            .order_by(AdminUser.full_name.asc())
        )
    ).all()
    return [TaskAssigneeOption(id=aid, full_name=name, role=slug) for aid, name, slug in rows]


async def list_tasks(
    db: AsyncSession,
    *,
    admin: AdminUser,
    scope: Literal["mine", "all"] = "mine",
    status_filter: Literal["open", "done"] | None = None,
) -> list[StaffTaskResponse]:
    stmt = select(StaffTask).order_by(
        StaffTask.due_date.asc().nulls_last(), StaffTask.created_at.desc()
    )
    if scope == "all":
        if not _is_task_manager(admin):
            raise ForbiddenError("Only Operations Manager or Super Admin may view all tasks.")
    else:
        stmt = stmt.where(
            or_(
                StaffTask.assignee_admin_id == admin.id,
                StaffTask.created_by_admin_id == admin.id,
            )
        )

    if status_filter == "open":
        stmt = stmt.where(
            StaffTask.status.in_([StaffTaskStatus.OPEN.value, StaffTaskStatus.IN_PROGRESS.value])
        )
    elif status_filter == "done":
        stmt = stmt.where(StaffTask.status == StaffTaskStatus.DONE.value)

    tasks = list((await db.execute(stmt)).scalars().all())
    return await _map_tasks(db, tasks)


async def create_task(
    db: AsyncSession,
    payload: StaffTaskCreateRequest,
    *,
    admin: AdminUser,
) -> StaffTaskResponse:
    assignee_id = payload.assignee_admin_id
    if assignee_id is None:
        assignee_id = admin.id
    elif assignee_id != admin.id:
        if not _is_task_manager(admin):
            raise ForbiddenError("Only Operations Manager or Super Admin may assign others.")
        await _load_active_assignee(db, assignee_id)
    else:
        await _load_active_assignee(db, assignee_id)

    await _validate_linked_entities(
        db,
        admin=admin,
        batch_id=payload.batch_id,
        booking_id=payload.booking_id,
    )

    task = StaffTask(
        title=payload.title,
        details=payload.details,
        status=StaffTaskStatus.OPEN.value,
        priority=payload.priority,
        due_date=payload.due_date,
        assignee_admin_id=assignee_id,
        created_by_admin_id=admin.id,
        batch_id=payload.batch_id,
        booking_id=payload.booking_id,
    )
    db.add(task)
    await db.flush()

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="task.created",
            resource_type="staff_task",
            resource_id=str(task.id),
            details={
                "priority": task.priority,
                "assignee_admin_id": str(assignee_id) if assignee_id else None,
                "batch_id": str(task.batch_id) if task.batch_id else None,
                "booking_id": str(task.booking_id) if task.booking_id else None,
            },
        )
    )
    if assignee_id is not None and assignee_id != admin.id:
        db.add(
            AuditLog(
                actor_admin_id=admin.id,
                action="task.assigned",
                resource_type="staff_task",
                resource_id=str(task.id),
                details={"assignee_admin_id": str(assignee_id)},
            )
        )
        notify(
            db,
            assignee_id,
            "task.assigned",
            f"New task assigned: {task.title}",
            "tasks",
            batch_id=task.batch_id,
            task_id=task.id,
            actor_admin_id=admin.id,
        )

    await db.commit()
    await db.refresh(task)
    return (await _map_tasks(db, [task]))[0]


async def update_task(
    db: AsyncSession,
    task_id: uuid.UUID,
    payload: StaffTaskUpdateRequest,
    *,
    admin: AdminUser,
) -> StaffTaskResponse:
    task = await db.get(StaffTask, task_id)
    if task is None:
        raise NotFoundError("Task was not found.")

    is_manager = _is_task_manager(admin)
    is_creator = task.created_by_admin_id == admin.id
    is_assignee = task.assignee_admin_id == admin.id

    if not (is_manager or is_creator or is_assignee):
        raise NotFoundError("Task was not found.")

    fields = payload.model_fields_set
    if not (is_manager or is_creator):
        non_status_fields = fields - {"status"}
        if non_status_fields:
            raise ForbiddenError("You may only update the status of your assigned task.")

    if "assignee_admin_id" in fields:
        new_assignee = payload.assignee_admin_id
        if new_assignee != task.assignee_admin_id:
            if not is_manager:
                raise ForbiddenError(
                    "Only Operations Manager or Super Admin may reassign tasks."
                )
            if new_assignee is not None:
                await _load_active_assignee(db, new_assignee)
            task.assignee_admin_id = new_assignee
            db.add(
                AuditLog(
                    actor_admin_id=admin.id,
                    action="task.assigned",
                    resource_type="staff_task",
                    resource_id=str(task.id),
                    details={
                        "assignee_admin_id": str(new_assignee) if new_assignee else None,
                    },
                )
            )
            notify(
                db,
                new_assignee,
                "task.assigned",
                f"Task assigned: {payload.title or task.title}",
                "tasks",
                batch_id=task.batch_id,
                task_id=task.id,
                actor_admin_id=admin.id,
            )

    if "title" in fields and payload.title is not None:
        task.title = payload.title
    if "details" in fields:
        task.details = payload.details
    if "priority" in fields and payload.priority is not None:
        task.priority = payload.priority
    if "due_date" in fields:
        task.due_date = payload.due_date
    if "status" in fields and payload.status is not None:
        task.status = payload.status
        if payload.status == StaffTaskStatus.DONE.value:
            task.completed_at = task.completed_at or datetime.now(UTC)
        else:
            task.completed_at = None

    await db.commit()
    await db.refresh(task)
    return (await _map_tasks(db, [task]))[0]


async def delete_task(
    db: AsyncSession,
    task_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> None:
    task = await db.get(StaffTask, task_id)
    if task is None:
        raise NotFoundError("Task was not found.")

    is_manager = _is_task_manager(admin)
    is_creator = task.created_by_admin_id == admin.id
    if not (is_manager or is_creator):
        raise ForbiddenError(
            "Only the task creator, Operations Manager, or Super Admin may delete."
        )

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="task.deleted",
            resource_type="staff_task",
            resource_id=str(task.id),
            details={"priority": task.priority, "status": task.status},
        )
    )
    await db.delete(task)
    await db.commit()
