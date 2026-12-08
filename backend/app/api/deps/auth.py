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
from app.core.security import decode_token
from app.models import AdminRoleSlug, AdminUser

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
        select(AdminUser)
        .options(selectinload(AdminUser.role))
        .where(AdminUser.id == admin_id)
    )
    admin = result.scalar_one_or_none()
    if admin is None or not admin.is_active or admin.role is None:
        raise UnauthorizedError("Administrator account is inactive or unavailable.")

    return admin


def require_roles(
    *allowed_roles: AdminRoleSlug,
) -> Callable[..., Coroutine[Any, Any, AdminUser]]:
    """Enforce role-based access control on admin endpoints (Super Admin always permitted)."""
    allowed = {role.value for role in allowed_roles}

    async def _role_guard(
        admin: Annotated[AdminUser, Depends(get_current_admin)],
    ) -> AdminUser:
        role_slug = admin.role.slug
        if role_slug == AdminRoleSlug.SUPER_ADMIN.value or role_slug in allowed:
            return admin
        raise ForbiddenError("Your role does not permit this operation.")

    return _role_guard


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

