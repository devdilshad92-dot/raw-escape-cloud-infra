import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import get_settings
from app.core.exceptions import UnauthorizedError
from app.core.rate_limit import login_rate_limiter
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    verify_password_constant_time,
)
from app.models import AdminRole, AdminRoleSlug, AdminUser, AuditLog
from app.schemas.admin_auth import AdminProfileSchema, AdminTokenResponse
from app.services.admin_sessions import get_live_session, open_session, revoke_sessions

DEFAULT_ROLE_DEFINITIONS: dict[AdminRoleSlug, dict[str, object]] = {
    AdminRoleSlug.SUPER_ADMIN: {
        "name": "Super Admin",
        "description": "Full administrative access across CMS, operations, and finance.",
        "permissions": ["*"],
    },
    AdminRoleSlug.OPERATIONS_MANAGER: {
        "name": "Operations Manager",
        "description": "Manage trips, batches, and customer bookings.",
        "permissions": ["trips:read", "trips:write", "batches:write", "bookings:write"],
    },
    AdminRoleSlug.FINANCE_MANAGER: {
        "name": "Finance Manager",
        "description": "Manage payments, refunds, expenses, and accounting exports.",
        "permissions": ["payments:read", "refunds:write", "expenses:write", "reports:export"],
    },
    AdminRoleSlug.CONTENT_MANAGER: {
        "name": "Content Manager",
        "description": "Manage homepage, categories, destinations, and trip content.",
        "permissions": ["settings:write", "categories:write", "trips:write", "media:upload"],
    },
    AdminRoleSlug.TREK_LEADER: {
        "name": "Trek Leader",
        "description": "Ground role: check-in, forest permits, balance collection, desk bookings.",
        "permissions": ["batches:read", "bookings:checkin", "bookings:offline", "balance:collect"],
    },
}


async def ensure_default_roles(db: AsyncSession) -> dict[str, AdminRole]:
    """Idempotently ensure the canonical RBAC roles exist in the database."""
    roles_by_slug: dict[str, AdminRole] = {}
    for slug, meta in DEFAULT_ROLE_DEFINITIONS.items():
        res = await db.execute(select(AdminRole).where(AdminRole.slug == slug.value))
        role = res.scalar_one_or_none()
        if role is None:
            role = AdminRole(
                slug=slug.value,
                name=str(meta["name"]),
                description=str(meta["description"]),
                permissions=list(meta["permissions"]),  # type: ignore[arg-type]
            )
            db.add(role)
        roles_by_slug[slug.value] = role
    await db.flush()
    return roles_by_slug


def build_admin_profile(admin: AdminUser) -> AdminProfileSchema:
    """Map an AdminUser ORM instance to its public-safe AdminProfileSchema."""
    return AdminProfileSchema(
        id=str(admin.id),
        email=admin.email,
        full_name=admin.full_name,
        role=admin.role.slug,
        permissions=list(admin.role.permissions or []),
        is_active=admin.is_active,
        permission_overrides=dict(admin.permission_overrides or {}),
        last_login_at=admin.last_login_at,
    )


async def authenticate_admin(
    db: AsyncSession,
    *,
    email: str,
    password: str,
    client_ip: str | None,
    user_agent: str | None = None,
) -> tuple[AdminTokenResponse, str]:
    """Authenticate an administrator, enforce login rate limiting, and audit the outcome."""
    settings = get_settings()
    rate_key = f"login:{client_ip or 'unknown'}:{email}"
    login_rate_limiter.check(
        rate_key,
        max_attempts=settings.login_rate_limit_max_attempts,
        window_seconds=settings.login_rate_limit_window_seconds,
    )
    login_rate_limiter.check(
        f"login-ip:{client_ip or 'unknown'}",
        max_attempts=settings.login_ip_rate_limit_max_attempts,
        window_seconds=settings.login_ip_rate_limit_window_seconds,
    )

    result = await db.execute(
        select(AdminUser)
        .options(selectinload(AdminUser.role))
        .where(AdminUser.email == email)
    )
    admin = result.scalar_one_or_none()

    password_valid = verify_password_constant_time(
        password,
        admin.password_hash if admin is not None else None,
    )

    if admin is None or not password_valid or not admin.is_active or admin.role is None:
        db.add(
            AuditLog(
                actor_admin_id=admin.id if admin is not None else None,
                action="admin.login_failed",
                resource_type="admin_auth",
                resource_id=str(admin.id) if admin is not None else None,
                details={"reason": "inactive" if (admin and not admin.is_active) else "bad_creds"},
                ip_address=client_ip,
            )
        )
        await db.commit()
        raise UnauthorizedError("Invalid email or password.")

    admin.last_login_at = datetime.now(UTC)
    session = await open_session(db, admin.id, user_agent=user_agent)
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="admin.login",
            resource_type="admin_auth",
            resource_id=str(admin.id),
            details={"role": admin.role.slug},
            ip_address=client_ip,
        )
    )
    await db.commit()

    access_token, expires_in = create_access_token(
        subject=str(admin.id),
        role=admin.role.slug,
        permissions=list(admin.role.permissions or []),
        session_id=str(session.id),
    )
    refresh_token = create_refresh_token(subject=str(admin.id), session_id=str(session.id))

    return (
        AdminTokenResponse(
            access_token=access_token,
            expires_in=expires_in,
            admin=build_admin_profile(admin),
        ),
        refresh_token,
    )


async def refresh_admin_session(db: AsyncSession, refresh_token: str) -> AdminTokenResponse:
    """Issue a new short-lived access token from a valid refresh token."""
    payload = decode_token(refresh_token, expected_type="refresh")
    try:
        admin_id = uuid.UUID(str(payload["sub"]))
    except ValueError as exc:
        raise UnauthorizedError("Invalid refresh token subject.") from exc

    result = await db.execute(
        select(AdminUser)
        .options(selectinload(AdminUser.role))
        .where(AdminUser.id == admin_id)
    )
    admin = result.scalar_one_or_none()
    if admin is None or not admin.is_active or admin.role is None:
        raise UnauthorizedError("Administrator account is inactive or unavailable.")
    session = await get_live_session(db, payload.get("sid"), admin.id)
    if session is None:
        raise UnauthorizedError("This sign-in has ended. Please sign in again.")
    session.last_used_at = datetime.now(UTC)
    await db.commit()

    access_token, expires_in = create_access_token(
        subject=str(admin.id),
        role=admin.role.slug,
        permissions=list(admin.role.permissions or []),
        session_id=str(session.id),
    )
    return AdminTokenResponse(
        access_token=access_token,
        expires_in=expires_in,
        admin=build_admin_profile(admin),
    )


async def end_admin_session(db: AsyncSession, refresh_token: str) -> None:
    """Revoke the session behind a refresh token; a bad or old token is simply ignored."""
    try:
        payload = decode_token(refresh_token, expected_type="refresh")
        admin_id = uuid.UUID(str(payload["sub"]))
        session_id = uuid.UUID(str(payload.get("sid")))
    except (UnauthorizedError, ValueError):
        return
    await revoke_sessions(db, admin_id, only=session_id)
    await db.commit()
