from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import get_current_admin
from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import UnauthorizedError
from app.models import AdminUser
from app.schemas.admin_auth import (
    AdminLoginRequest,
    AdminProfileSchema,
    AdminRefreshRequest,
    AdminTokenResponse,
)
from app.services.admin_auth import (
    authenticate_admin,
    build_admin_profile,
    end_admin_session,
    refresh_admin_session,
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

