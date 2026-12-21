import uuid
from collections.abc import Callable, Coroutine
from typing import Annotated, Any

from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.exceptions import ForbiddenError, UnauthorizedError
from app.core.permissions import capability_override
from app.core.security import decode_token
from app.models import AdminRoleSlug, AdminUser, StaffCapability
from app.services.admin_sessions import get_live_session

_bearer_scheme = HTTPBearer(auto_error=False)


async def get_current_admin(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer_scheme)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AdminUser:
    """Authenticate an active administrator from the Authorization Bearer JWT."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise UnauthorizedError("Missing Bearer authentication token.")

    payload = decode_token(credentials.credentials, expected_type="access")
    try:
        admin_id = uuid.UUID(str(payload["sub"]))
    except ValueError as exc:
        raise UnauthorizedError("Invalid authentication subject.") from exc

    result = await db.execute(
        select(AdminUser).options(selectinload(AdminUser.role)).where(AdminUser.id == admin_id)
    )
    admin = result.scalar_one_or_none()
    if admin is None or not admin.is_active or admin.role is None:
        raise UnauthorizedError("Administrator account is inactive or unavailable.")
    session_id = payload.get("sid")
    if session_id is not None and await get_live_session(db, session_id, admin.id) is None:
        raise UnauthorizedError("This sign-in has ended. Please sign in again.")

    return admin


def get_current_session_id(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer_scheme)],
) -> uuid.UUID | None:
    """Return the `sid` claim from the caller's Bearer access token, if present and valid."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise UnauthorizedError("Missing Bearer authentication token.")
    payload = decode_token(credentials.credentials, expected_type="access")
    raw_sid = payload.get("sid")
    if raw_sid is None:
        return None
    try:
        return uuid.UUID(str(raw_sid))
    except ValueError:
        return None


def require_roles(
    *allowed_roles: AdminRoleSlug,
    capability: StaffCapability | None = None,
    granted_by: StaffCapability | None = None,
) -> Callable[..., Coroutine[Any, Any, AdminUser]]:
    """Enforce role-based access control on admin endpoints (Super Admin always permitted).

    `capability`: a per-user override grants or revokes access regardless of role.
    `granted_by`: an override set to true grants access; it never revokes the role default.
    """
    allowed = {role.value for role in allowed_roles}

    async def _role_guard(
        admin: Annotated[AdminUser, Depends(get_current_admin)],
    ) -> AdminUser:
        role_slug = admin.role.slug
        if role_slug == AdminRoleSlug.SUPER_ADMIN.value:
            return admin
        if capability is not None:
            override = capability_override(admin, capability)
            if override is not None:
                if override:
                    return admin
                raise ForbiddenError("Your access to this operation has been revoked.")
        if granted_by is not None and capability_override(admin, granted_by) is True:
            return admin
        if role_slug in allowed:
            return admin
        raise ForbiddenError("Your role does not permit this operation.")

    return _role_guard


def require_devops() -> Callable[..., Coroutine[Any, Any, AdminUser]]:
    """Restrict a route to accounts explicitly granted the DevOps telemetry view.

    Deliberately independent of role: even a Super Admin is refused unless the
    per-account `can_view_devops` flag is set, so infrastructure telemetry stays
    limited to the hidden owner account.
    """

    async def _devops_guard(
        admin: Annotated[AdminUser, Depends(get_current_admin)],
    ) -> AdminUser:
        if not admin.can_view_devops:
            raise ForbiddenError("Your account does not permit DevOps telemetry.")
        return admin

    return _devops_guard


def require_permissions(
    *required_permissions: str,
) -> Callable[..., Coroutine[Any, Any, AdminUser]]:
    """Enforce fine-grained permission checks stored on AdminRole.permissions."""
    required_set = set(required_permissions)

    async def _permission_guard(
        admin: Annotated[AdminUser, Depends(get_current_admin)],
    ) -> AdminUser:
        granted = set(admin.role.permissions or [])
        if "*" in granted or required_set.issubset(granted):
            return admin
        raise ForbiddenError("Missing required administrative permission.")

    return _permission_guard
