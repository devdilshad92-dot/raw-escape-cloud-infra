import uuid
from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import get_current_admin, get_current_session_id
from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import ConflictError, NotFoundError, UnauthorizedError
from app.models import AdminUser, AuditLog
from app.schemas.admin_auth import (
    AdminLoginRequest,
    AdminProfileSchema,
    AdminRefreshRequest,
    AdminRevokeOthersResponse,
    AdminSessionListResponse,
    AdminSessionSchema,
    AdminTokenResponse,
)
from app.services.admin_auth import (
    authenticate_admin,
    build_admin_profile,
    end_admin_session,
    refresh_admin_session,
)
from app.services.admin_sessions import (
    describe_device,
    list_live_sessions,
    revoke_other_sessions,
    revoke_own_session,
)

REFRESH_COOKIE_NAME = "raw_escape_refresh"
REFRESH_COOKIE_PATH = "/api/admin/auth"

admin_auth_router = APIRouter(prefix="/admin/auth", tags=["admin-auth"])


@admin_auth_router.post("/login", response_model=AdminTokenResponse)
async def admin_login(
    payload: AdminLoginRequest,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AdminTokenResponse:
    """Authenticate an administrator and issue a short-lived access token + HttpOnly refresh."""
    client_ip = request.client.host if request.client else None
    token_response, refresh_token = await authenticate_admin(
        db,
        email=payload.email,
        password=payload.password,
        client_ip=client_ip,
        user_agent=request.headers.get("user-agent"),
    )

    settings = get_settings()
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=refresh_token,
        httponly=True,
        samesite="lax",
        secure=settings.app_env in {"staging", "production"},
        max_age=settings.refresh_token_expire_days * 86400,
        path=REFRESH_COOKIE_PATH,
    )
    return token_response


@admin_auth_router.post("/refresh", response_model=AdminTokenResponse)
async def admin_refresh(
    db: Annotated[AsyncSession, Depends(get_db)],
    refresh_cookie: Annotated[str | None, Cookie(alias=REFRESH_COOKIE_NAME)] = None,
    body: AdminRefreshRequest | None = None,
) -> AdminTokenResponse:
    """Rotate/issue a new short-lived access token from the HttpOnly refresh cookie."""
    token = refresh_cookie or (body.refresh_token if body else None)
    if not token:
        raise UnauthorizedError("Missing refresh token.")
    return await refresh_admin_session(db, token)


@admin_auth_router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def admin_logout(
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    refresh_cookie: Annotated[str | None, Cookie(alias=REFRESH_COOKIE_NAME)] = None,
) -> None:
    """End this sign-in on the server and clear the refresh token cookie."""
    if refresh_cookie:
        await end_admin_session(db, refresh_cookie)
    response.delete_cookie(key=REFRESH_COOKIE_NAME, path=REFRESH_COOKIE_PATH)


@admin_auth_router.get("/me", response_model=AdminProfileSchema)
async def admin_me(
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
) -> AdminProfileSchema:
    """Return the authenticated administrator profile and granted permissions."""
    return build_admin_profile(current_admin)


@admin_auth_router.get("/sessions", response_model=AdminSessionListResponse)
async def list_admin_sessions(
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    current_session_id: Annotated[uuid.UUID | None, Depends(get_current_session_id)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AdminSessionListResponse:
    """List the caller's live sign-in sessions, newest last-used first."""
    rows = await list_live_sessions(db, current_admin.id)
    return AdminSessionListResponse(
        sessions=[
            AdminSessionSchema(
                id=str(row.id),
                created_at=row.created_at,
                last_used_at=row.last_used_at,
                device_label=describe_device(row.user_agent),
                current=current_session_id is not None and row.id == current_session_id,
            )
            for row in rows
        ]
    )


@admin_auth_router.delete("/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_admin_session(
    session_id: uuid.UUID,
    request: Request,
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    current_session_id: Annotated[uuid.UUID | None, Depends(get_current_session_id)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> None:
    """End one other live sign-in session owned by the caller."""
    if current_session_id is not None and session_id == current_session_id:
        raise ConflictError("This is your current sign-in. Sign out instead.")
    revoked = await revoke_own_session(db, current_admin.id, session_id)
    if not revoked:
        raise NotFoundError("Session not found.")
    client_ip = request.client.host if request.client else None
    db.add(
        AuditLog(
            actor_admin_id=current_admin.id,
            action="admin.session_revoked",
            resource_type="admin_session",
            resource_id=str(session_id),
            details={"scope": "single"},
            ip_address=client_ip,
        )
    )
    await db.commit()


@admin_auth_router.post("/sessions/revoke-others", response_model=AdminRevokeOthersResponse)
async def revoke_other_admin_sessions(
    request: Request,
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    current_session_id: Annotated[uuid.UUID | None, Depends(get_current_session_id)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AdminRevokeOthersResponse:
    """End every other live sign-in session owned by the caller."""
    if current_session_id is None:
        raise ConflictError("Cannot identify your current sign-in. Please sign in again.")
    revoked_count = await revoke_other_sessions(
        db, current_admin.id, keep_session_id=current_session_id
    )
    client_ip = request.client.host if request.client else None
    db.add(
        AuditLog(
            actor_admin_id=current_admin.id,
            action="admin.sessions_revoked_others",
            resource_type="admin_auth",
            resource_id=str(current_admin.id),
            details={"revoked_count": revoked_count},
            ip_address=client_ip,
        )
    )
    await db.commit()
    return AdminRevokeOthersResponse(revoked_count=revoked_count)

