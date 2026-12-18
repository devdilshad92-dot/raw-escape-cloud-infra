"""Per-admin inbox notifications written inside the caller's database transaction."""

import uuid
from datetime import UTC, datetime

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminNotification, AdminUser
from app.schemas.productivity import (
    AdminNotificationResponse,
    AdminNotificationsListResponse,
    AdminNotificationsReadRequest,
    AdminNotificationsReadResponse,
)


def notify(
    db: AsyncSession,
    admin_id: uuid.UUID | None,
    kind: str,
    title: str,
    tab: str,
    batch_id: uuid.UUID | None = None,
    task_id: uuid.UUID | None = None,
    *,
    actor_admin_id: uuid.UUID | None = None,
) -> AdminNotification | None:
    """Queue a notification inside the caller's transaction, never notifying the actor."""
    if admin_id is None:
        return None
    if actor_admin_id is not None and admin_id == actor_admin_id:
        return None
    note = AdminNotification(
        admin_user_id=admin_id,
        kind=kind[:40],
        title=title[:200],
        tab=tab[:20],
        batch_id=batch_id,
        task_id=task_id,
    )
    db.add(note)
    return note


async def _unread_count(db: AsyncSession, admin_id: uuid.UUID) -> int:
    return int(
        (
            await db.execute(
                select(func.count())
                .select_from(AdminNotification)
                .where(
                    AdminNotification.admin_user_id == admin_id,
                    AdminNotification.read_at.is_(None),
                )
            )
        ).scalar_one()
    )


async def list_notifications(
    db: AsyncSession,
    *,
    admin: AdminUser,
    limit: int = 20,
) -> AdminNotificationsListResponse:
    clamped = max(1, min(limit, 50))
    rows = (
        await db.execute(
            select(AdminNotification)
            .where(AdminNotification.admin_user_id == admin.id)
            .order_by(AdminNotification.created_at.desc(), AdminNotification.id.desc())
            .limit(clamped)
        )
    ).scalars()
    unread = await _unread_count(db, admin.id)
    return AdminNotificationsListResponse(
        unread=unread,
        items=[AdminNotificationResponse.model_validate(row) for row in rows],
    )


async def mark_notifications_read(
    db: AsyncSession,
    payload: AdminNotificationsReadRequest,
    *,
    admin: AdminUser,
) -> AdminNotificationsReadResponse:
    now = datetime.now(UTC)
    stmt = (
        update(AdminNotification)
        .where(
            AdminNotification.admin_user_id == admin.id,
            AdminNotification.read_at.is_(None),
        )
        .values(read_at=now)
    )
    if not payload.all:
        stmt = stmt.where(AdminNotification.id.in_(payload.ids or []))
    await db.execute(stmt)
    await db.commit()
    return AdminNotificationsReadResponse(unread=await _unread_count(db, admin.id))
