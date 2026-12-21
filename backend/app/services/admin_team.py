"""Team & Roles management: staff accounts, role assignment, suspension, password resets."""

import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.exceptions import ConflictError, NotFoundError
from app.core.security import hash_password
from app.models import AdminRole, AdminRoleSlug, AdminTwoFactor, AdminUser, AuditLog, StaffPayType
from app.schemas.admin_team import (
    AdminRoleOption,
    AdminStaffCreateRequest,
    AdminStaffResponse,
    AdminStaffUpdateRequest,
    StaffProfileFields,
)
from app.services.admin_auth import DEFAULT_ROLE_DEFINITIONS, ensure_default_roles
from app.services.admin_sessions import revoke_sessions
from app.services.finance import _to_paise
from app.services.notifications import notify
from app.services.two_factor import clear_two_factor, is_two_factor_confirmed


def normalize_staff_name(name: str) -> str:
    """Normalise a staff name or referral source for case- and space-insensitive matching."""
    return " ".join(name.split()).casefold()


async def resolve_referring_staff(db: AsyncSession, source: str | None) -> uuid.UUID | None:
    """Return the id of the single active staff member matching source, or None."""
    key = normalize_staff_name(source or "")
    if not key:
        return None
    rows = (
        await db.execute(
            select(AdminUser.id, AdminUser.full_name).where(AdminUser.is_active.is_(True))
        )
    ).all()
    matches = [uid for uid, full_name in rows if normalize_staff_name(full_name) == key]
    return matches[0] if len(matches) == 1 else None


async def _ensure_unique_staff_name(
    db: AsyncSession, full_name: str, *, exclude_id: uuid.UUID | None = None
) -> None:
    key = normalize_staff_name(full_name)
    stmt = select(AdminUser.id, AdminUser.full_name)
    if exclude_id is not None:
        stmt = stmt.where(AdminUser.id != exclude_id)
    rows = (await db.execute(stmt)).all()
    if any(normalize_staff_name(existing_name) == key for _, existing_name in rows):
        raise ConflictError("Another staff member already uses this name.")


def _to_response(user: AdminUser, *, two_factor_enabled: bool = False) -> AdminStaffResponse:
    return AdminStaffResponse(
        id=str(user.id),
        full_name=user.full_name,
        email=user.email,
        role=AdminRoleSlug(user.role.slug),
        role_name=user.role.name,
        is_active=user.is_active,
        created_at=user.created_at,
        last_login_at=user.last_login_at,
        phone=user.phone,
        blood_group=user.blood_group,
        emergency_contact_name=user.emergency_contact_name,
        emergency_contact_phone=user.emergency_contact_phone,
        certification_note=user.certification_note,
        pay_type=StaffPayType(user.pay_type),
        monthly_salary_paise=user.monthly_salary_paise,
        per_trip_fee_paise=user.per_trip_fee_paise,
        referral_commission_per_seat_paise=user.referral_commission_per_seat_paise,
        upi_id=user.upi_id,
        permission_overrides=dict(user.permission_overrides or {}),
        two_factor_enabled=two_factor_enabled,
    )


# Contact and safety fields: the audit log records that they changed, never their values.
_CONTACT_FIELDS = (
    "phone",
    "blood_group",
    "emergency_contact_name",
    "emergency_contact_phone",
    "certification_note",
)
# Compensation: values are audited so payroll changes can be reconstructed.
_PAY_AMOUNT_FIELDS = {
    "monthly_salary_inr": "monthly_salary_paise",
    "per_trip_fee_inr": "per_trip_fee_paise",
    "referral_commission_per_seat_inr": "referral_commission_per_seat_paise",
}


def _apply_profile(user: AdminUser, payload: StaffProfileFields, changes: dict[str, Any]) -> None:
    """Copy explicitly sent profile/pay fields onto the user, recording what changed."""
    fields = payload.model_fields_set
    for name in _CONTACT_FIELDS:
        if name in fields and getattr(payload, name) != getattr(user, name):
            setattr(user, name, getattr(payload, name))
            changes.setdefault("profile_fields", []).append(name)
    new_pay_type = payload.pay_type.value if payload.pay_type is not None else None
    if "pay_type" in fields and new_pay_type and new_pay_type != user.pay_type:
        changes["pay_type"] = {"from": user.pay_type, "to": new_pay_type}
        user.pay_type = new_pay_type
    for request_name, column in _PAY_AMOUNT_FIELDS.items():
        amount = getattr(payload, request_name)
        if request_name in fields and amount is not None:
            paise = _to_paise(amount)
            if paise != getattr(user, column):
                changes[column] = {"from": getattr(user, column), "to": paise}
                setattr(user, column, paise)
    if "upi_id" in fields and payload.upi_id != user.upi_id:
        user.upi_id = payload.upi_id
        changes.setdefault("profile_fields", []).append("upi_id")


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
    rows = list(
        (
            await db.execute(
                select(AdminUser)
                .options(selectinload(AdminUser.role))
                .where(AdminUser.is_hidden.is_(False))
                .order_by(AdminUser.created_at.asc())
            )
        ).scalars()
    )
    enabled_ids = set(
        (
            await db.execute(
                select(AdminTwoFactor.admin_user_id).where(
                    AdminTwoFactor.confirmed_at.is_not(None)
                )
            )
        ).scalars()
    )
    return [_to_response(row, two_factor_enabled=row.id in enabled_ids) for row in rows]


async def _role_for(db: AsyncSession, slug: AdminRoleSlug) -> AdminRole:
    roles = await ensure_default_roles(db)
    return roles[slug.value]


async def create_staff(
    db: AsyncSession, payload: AdminStaffCreateRequest, *, actor: AdminUser
) -> AdminStaffResponse:
    existing = await db.execute(select(AdminUser.id).where(AdminUser.email == payload.email))
    if existing.scalar_one_or_none() is not None:
        raise ConflictError("A staff member with this email already exists.")
    await _ensure_unique_staff_name(db, payload.full_name)

    role = await _role_for(db, payload.role)
    user = AdminUser(
        email=payload.email,
        full_name=payload.full_name,
        password_hash=hash_password(payload.password),
        role_id=role.id,
        is_active=True,
        permission_overrides={},
    )
    user.role = role
    _apply_profile(user, payload, {})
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
    return _to_response(user, two_factor_enabled=await is_two_factor_confirmed(db, user.id))


async def _other_active_super_admins(db: AsyncSession, exclude_id: uuid.UUID) -> int:
    # Lock the active super admin rows so two concurrent demotions cannot both pass the check.
    locked = await db.execute(
        select(AdminUser.id)
        .join(AdminRole, AdminUser.role_id == AdminRole.id)
        .where(
            AdminRole.slug == AdminRoleSlug.SUPER_ADMIN.value,
            AdminUser.is_active.is_(True),
            # The hidden platform admin never keeps the visible team above the minimum,
            # so the last visible Super Admin cannot be demoted or suspended.
            AdminUser.is_hidden.is_(False),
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
            .where(AdminUser.id == staff_id, AdminUser.is_hidden.is_(False))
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
        await _ensure_unique_staff_name(db, payload.full_name, exclude_id=user.id)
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

    _apply_profile(user, payload, changes)

    if "permission_overrides" in fields and payload.permission_overrides is not None:
        new_overrides = {cap.value: bool(v) for cap, v in payload.permission_overrides.items()}
        if new_overrides != dict(user.permission_overrides or {}):
            changes["permission_overrides"] = {
                "from": dict(user.permission_overrides or {}),
                "to": new_overrides,
            }
            user.permission_overrides = new_overrides

    if "password" in fields and payload.password:
        user.password_hash = hash_password(payload.password)
        changes["password_reset"] = True

    if "password_reset" in changes or changes.get("is_active", {}).get("to") is False:
        await revoke_sessions(db, user.id)

    if changes:
        action = "team.staff_updated"
        if set(changes) == {"is_active"}:
            action = "team.staff_reactivated" if new_active else "team.staff_suspended"
        elif set(changes) == {"role"}:
            action = "team.role_changed"
        elif set(changes) == {"password_reset"}:
            action = "team.password_reset"
        elif set(changes) == {"permission_overrides"}:
            action = "team.permissions_changed"
        elif set(changes) <= {"pay_type", *_PAY_AMOUNT_FIELDS.values()}:
            action = "team.compensation_changed"
        _audit(db, actor=actor, action=action, target=user, details=changes)
        await db.commit()
        await db.refresh(user, attribute_names=["role"])

    return _to_response(user, two_factor_enabled=await is_two_factor_confirmed(db, user.id))


async def reset_staff_two_factor(
    db: AsyncSession,
    staff_id: uuid.UUID,
    *,
    actor: AdminUser,
) -> AdminStaffResponse:
    """Super admin reset of another staff member's two-factor enrolment."""
    if staff_id == actor.id:
        raise ConflictError(
            "You cannot reset your own two-factor sign-in here. "
            "Turn it off from Sign-in & security."
        )
    user = (
        await db.execute(
            select(AdminUser)
            .options(selectinload(AdminUser.role))
            .where(AdminUser.id == staff_id, AdminUser.is_hidden.is_(False))
            .with_for_update(of=AdminUser)
        )
    ).scalar_one_or_none()
    if user is None:
        raise NotFoundError("Staff member was not found.")

    had_two_factor = await clear_two_factor(db, user.id)
    if had_two_factor:
        await revoke_sessions(db, user.id)
    _audit(
        db,
        actor=actor,
        action="team.two_factor_reset",
        target=user,
        details={"had_two_factor": had_two_factor},
    )
    if had_two_factor:
        notify(
            db,
            user.id,
            kind="security",
            title="Your two-factor sign-in was reset by a super admin.",
            tab="overview",
            actor_admin_id=actor.id,
        )
    await db.commit()
    await db.refresh(user, attribute_names=["role"])
    return _to_response(user, two_factor_enabled=False)
