"""Scope trek leaders to the departures they coordinate."""

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import NotFoundError
from app.models import AdminRoleSlug, AdminUser, Batch


def is_batch_scoped(admin: AdminUser) -> bool:
    """True for trek leaders; permission overrides never widen departure scope."""
    return admin.role.slug == AdminRoleSlug.TREK_LEADER.value


async def ensure_batch_access(
    db: AsyncSession,
    admin: AdminUser,
    batch_id: uuid.UUID,
    *,
    message: str = "Booking was not found.",
) -> None:
    """Raise 404 if a batch-scoped admin is not assigned as this batch's coordinator."""
    if not is_batch_scoped(admin):
        return
    allowed = await db.scalar(
        select(Batch.id).where(Batch.id == batch_id, Batch.coordinator_admin_id == admin.id)
    )
    if allowed is None:
        raise NotFoundError(message)
