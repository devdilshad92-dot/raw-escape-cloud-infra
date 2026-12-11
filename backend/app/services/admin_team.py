"""Team & Roles management: staff accounts, role assignment, suspension, password resets."""

import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.exceptions import ConflictError, NotFoundError
from app.core.security import hash_password
from app.models import AdminRole, AdminRoleSlug, AdminUser, AuditLog
from app.schemas.admin_team import (
    AdminRoleOption,
    AdminStaffCreateRequest,
    AdminStaffResponse,
    AdminStaffUpdateRequest,
)
from app.services.admin_auth import DEFAULT_ROLE_DEFINITIONS, ensure_default_roles


def _to_response(user: AdminUser) -> AdminStaffResponse:
    return AdminStaffResponse(
        id=str(user.id),
        full_name=user.full_name,
        email=user.email,
        role=AdminRoleSlug(user.role.slug),
        role_name=user.role.name,
        is_active=user.is_active,
        created_at=user.created_at,
        last_login_at=user.last_login_at,
    )


def _audit(
    db: AsyncSession,
    *,
    actor: AdminUser,
    action: str,
    target: AdminUser,
    details: dict[str, Any],
) -> None:
    db.add(
        AuditLog(
            actor_admin_id=actor.id,
            action=action,
            resource_type="admin_user",
            resource_id=str(target.id),
            details=details,
        )
    )


def list_role_options() -> list[AdminRoleOption]:
    return [
        AdminRoleOption(slug=slug, name=str(meta["name"]), description=str(meta["description"]))
        for slug, meta in DEFAULT_ROLE_DEFINITIONS.items()
    ]


async def list_staff(db: AsyncSession) -> list[AdminStaffResponse]:
    rows = (
        await db.execute(
            select(AdminUser)
            .options(selectinload(AdminUser.role))
            .order_by(AdminUser.created_at.asc())
        )
    ).scalars()
    return [_to_response(row) for row in rows]


async def _role_for(db: AsyncSession, slug: AdminRoleSlug) -> AdminRole:
    roles = await ensure_default_roles(db)
    return roles[slug.value]


async def create_staff(
    db: AsyncSession, payload: AdminStaffCreateRequest, *, actor: AdminUser
) -> AdminStaffResponse:
    existing = await db.execute(select(AdminUser.id).where(AdminUser.email == payload.email))
    if existing.scalar_one_or_none() is not None:
        raise ConflictError("A staff member with this email already exists.")

    role = await _role_for(db, payload.role)
    user = AdminUser(
        email=payload.email,
        full_name=payload.full_name,
        password_hash=hash_password(payload.password),
        role_id=role.id,
        is_active=True,
    )
    user.role = role
    db.add(user)
    await db.flush()
    _audit(
        db,
        actor=actor,
        action="team.staff_created",
        target=user,
        details={"email": user.email, "role": role.slug},
    )
    await db.commit()
    await db.refresh(user, attribute_names=["role", "created_at"])
    return _to_response(user)


async def _other_active_super_admins(db: AsyncSession, exclude_id: uuid.UUID) -> int:
    # Lock the active super admin rows so two concurrent demotions cannot both pass the check.
    locked = await db.execute(
        select(AdminUser.id)
        .join(AdminRole, AdminUser.role_id == AdminRole.id)
        .where(
            AdminRole.slug == AdminRoleSlug.SUPER_ADMIN.value,
            AdminUser.is_active.is_(True),
            AdminUser.id != exclude_id,
        )
        .with_for_update(of=AdminUser)
    )
    return len(locked.scalars().all())


async def update_staff(
    db: AsyncSession,
    staff_id: uuid.UUID,
    payload: AdminStaffUpdateRequest,
    *,
    actor: AdminUser,
) -> AdminStaffResponse:
    user = (
        await db.execute(
            select(AdminUser)
            .options(selectinload(AdminUser.role))
            .where(AdminUser.id == staff_id)
            .with_for_update(of=AdminUser)
        )
    ).scalar_one_or_none()
    if user is None:
        raise NotFoundError("Staff member was not found.")

    fields = payload.model_fields_set
    changes: dict[str, Any] = {}

    new_role = payload.role if "role" in fields and payload.role is not None else None
    new_active = (
        payload.is_active if "is_active" in fields and payload.is_active is not None else None
    )

    is_super_now = user.role.slug == AdminRoleSlug.SUPER_ADMIN.value and user.is_active
    loses_super = is_super_now and (
        (new_role is not None and new_role != AdminRoleSlug.SUPER_ADMIN) or new_active is False
    )
    if loses_super and await _other_active_super_admins(db, user.id) == 0:
        raise ConflictError(
            "This is the last active super admin. Promote another super admin first."
        )

    if "full_name" in fields and payload.full_name and payload.full_name != user.full_name:
        changes["full_name"] = {"from": user.full_name, "to": payload.full_name}
        user.full_name = payload.full_name

    if new_role is not None and new_role.value != user.role.slug:
        role = await _role_for(db, new_role)
        changes["role"] = {"from": user.role.slug, "to": role.slug}
        user.role_id = role.id
        user.role = role

    if new_active is not None and new_active != user.is_active:
        changes["is_active"] = {"from": user.is_active, "to": new_active}
        user.is_active = new_active

    if "password" in fields and payload.password:
        user.password_hash = hash_password(payload.password)
        changes["password_reset"] = True

    if changes:
        action = "team.staff_updated"
        if set(changes) == {"is_active"}:
            action = "team.staff_reactivated" if new_active else "team.staff_suspended"
        elif set(changes) == {"role"}:
            action = "team.role_changed"
        elif set(changes) == {"password_reset"}:
            action = "team.password_reset"
        _audit(db, actor=actor, action=action, target=user, details=changes)
        await db.commit()
        await db.refresh(user, attribute_names=["role"])

    return _to_response(user)
