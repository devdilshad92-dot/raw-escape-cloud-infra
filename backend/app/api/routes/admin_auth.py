import secrets
import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, Request, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import get_current_admin, get_current_session_id
from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import ConflictError, NotFoundError, UnauthorizedError
from app.core.rate_limit import two_factor_rate_limiter
from app.core.security import hash_password, verify_password
from app.models import AdminTwoFactor, AdminUser, AuditLog
from app.schemas.admin_auth import (
    AdminLoginRequest,
    AdminPasswordChangeRequest,
    AdminProfileSchema,
    AdminRefreshRequest,
    AdminRevokeOthersResponse,
    AdminSessionListResponse,
    AdminSessionSchema,
    AdminTokenResponse,
    AdminTwoFactorChallengeResponse,
    AdminTwoFactorConfirmRequest,
    AdminTwoFactorDisableRequest,
    AdminTwoFactorLoginRequest,
    AdminTwoFactorRecoveryCodesResponse,
    AdminTwoFactorRegenerateRequest,
    AdminTwoFactorSetupRequest,
    AdminTwoFactorSetupResponse,
    AdminTwoFactorStatusResponse,
)
from app.services.admin_auth import (
    TWO_FACTOR_MAX_ATTEMPTS,
    TWO_FACTOR_WINDOW_SECONDS,
    TWO_FACTOR_WRONG_CODE_MESSAGE,
    authenticate_admin,
    build_admin_profile,
    end_admin_session,
    refresh_admin_session,
    verify_two_factor_login,
)
from app.services.admin_sessions import (
    describe_device,
    list_live_sessions,
    revoke_other_sessions,
    revoke_own_session,
    revoke_sessions,
)
from app.services.two_factor import (
    NONCE_BYTES,
    build_otpauth_uri,
    clear_two_factor,
    consume_recovery_code,
    consume_totp_code,
    count_unused_recovery_codes,
    derive_totp_secret,
    encode_secret_base32,
    get_two_factor_record,
    replace_recovery_codes,
    verify_totp_code,
)

REFRESH_COOKIE_NAME = "raw_escape_refresh"
REFRESH_COOKIE_PATH = "/api/admin/auth"

admin_auth_router = APIRouter(prefix="/admin/auth", tags=["admin-auth"])


def _set_refresh_cookie(response: Response, refresh_token: str) -> None:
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


def _forbid_caching(response: Response) -> None:
    """Keep one-time secrets and sign-in tokens out of browser and proxy caches."""
    response.headers["Cache-Control"] = "private, no-store"


def _check_account_two_factor_rate_limit(admin_id: uuid.UUID, action: str) -> None:
    two_factor_rate_limiter.check(
        f"2fa-account:{action}:{admin_id}",
        max_attempts=TWO_FACTOR_MAX_ATTEMPTS,
        window_seconds=TWO_FACTOR_WINDOW_SECONDS,
    )


@admin_auth_router.post(
    "/login", response_model=AdminTokenResponse | AdminTwoFactorChallengeResponse
)
async def admin_login(
    payload: AdminLoginRequest,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AdminTokenResponse | AdminTwoFactorChallengeResponse:
    """Authenticate an administrator and issue tokens, or return a 2FA challenge if enrolled."""
    client_ip = request.client.host if request.client else None
    result, refresh_token = await authenticate_admin(
        db,
        email=payload.email,
        password=payload.password,
        client_ip=client_ip,
        user_agent=request.headers.get("user-agent"),
    )

    _forbid_caching(response)
    if refresh_token is not None:
        _set_refresh_cookie(response, refresh_token)
    return result


@admin_auth_router.post("/login/two-factor", response_model=AdminTokenResponse)
async def admin_login_two_factor(
    payload: AdminTwoFactorLoginRequest,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AdminTokenResponse:
    """Complete a two-factor sign-in using a challenge JWT and a TOTP or recovery code."""
    client_ip = request.client.host if request.client else None
    token_response, refresh_token = await verify_two_factor_login(
        db,
        challenge_token=payload.challenge_token,
        code=payload.code,
        client_ip=client_ip,
        user_agent=request.headers.get("user-agent"),
    )
    _forbid_caching(response)
    _set_refresh_cookie(response, refresh_token)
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


@admin_auth_router.get("/two-factor", response_model=AdminTwoFactorStatusResponse)
async def get_two_factor_status(
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AdminTwoFactorStatusResponse:
    """Return whether two-factor sign-in is enabled on the caller's own account."""
    record = await get_two_factor_record(db, current_admin.id)
    if record is None:
        return AdminTwoFactorStatusResponse(enabled=False, pending_setup=False)
    if record.confirmed_at is None:
        return AdminTwoFactorStatusResponse(enabled=False, pending_setup=True)
    remaining = await count_unused_recovery_codes(db, current_admin.id)
    return AdminTwoFactorStatusResponse(
        enabled=True,
        pending_setup=False,
        confirmed_at=record.confirmed_at,
        recovery_codes_remaining=remaining,
    )


@admin_auth_router.post("/two-factor/setup", response_model=AdminTwoFactorSetupResponse)
async def setup_two_factor(
    payload: AdminTwoFactorSetupRequest,
    request: Request,
    response: Response,
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AdminTwoFactorSetupResponse:
    """Start or restart two-factor enrolment after verifying the caller's current password."""
    _forbid_caching(response)
    _check_account_two_factor_rate_limit(current_admin.id, "setup")
    if not verify_password(payload.password, current_admin.password_hash):
        raise UnauthorizedError("Incorrect password.")

    # The account row always exists, so locking it also serialises two first-time setups.
    await db.execute(
        select(AdminUser.id).where(AdminUser.id == current_admin.id).with_for_update()
    )
    record = await db.scalar(
        select(AdminTwoFactor)
        .where(AdminTwoFactor.admin_user_id == current_admin.id)
        .with_for_update()
    )
    if record is not None and record.confirmed_at is not None:
        raise ConflictError("Two-factor sign-in is already turned on.")

    nonce = secrets.token_bytes(NONCE_BYTES)
    if record is None:
        record = AdminTwoFactor(
            admin_user_id=current_admin.id,
            nonce=nonce,
            confirmed_at=None,
            last_used_step=None,
        )
        db.add(record)
    else:
        record.nonce = nonce
        record.last_used_step = None

    client_ip = request.client.host if request.client else None
    db.add(
        AuditLog(
            actor_admin_id=current_admin.id,
            action="admin.two_factor_setup_started",
            resource_type="admin_two_factor",
            resource_id=str(current_admin.id),
            details={},
            ip_address=client_ip,
        )
    )
    await db.commit()

    secret = derive_totp_secret(current_admin.id, nonce)
    secret_b32 = encode_secret_base32(secret)
    uri = build_otpauth_uri(secret_b32=secret_b32, account_name=current_admin.email)
    return AdminTwoFactorSetupResponse(otpauth_uri=uri, secret=secret_b32)


@admin_auth_router.post(
    "/two-factor/confirm", response_model=AdminTwoFactorRecoveryCodesResponse
)
async def confirm_two_factor(
    payload: AdminTwoFactorConfirmRequest,
    request: Request,
    response: Response,
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    current_session_id: Annotated[uuid.UUID | None, Depends(get_current_session_id)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AdminTwoFactorRecoveryCodesResponse:
    """Confirm pending two-factor setup with a live code, issue recovery codes, end others."""
    _forbid_caching(response)
    _check_account_two_factor_rate_limit(current_admin.id, "confirm")
    record = await db.scalar(
        select(AdminTwoFactor)
        .where(AdminTwoFactor.admin_user_id == current_admin.id)
        .with_for_update()
    )
    if record is None or record.confirmed_at is not None:
        raise ConflictError("Start two-factor setup first.")

    secret = derive_totp_secret(current_admin.id, record.nonce)
    matched_step = verify_totp_code(secret, payload.code)
    if matched_step is None:
        raise UnauthorizedError(TWO_FACTOR_WRONG_CODE_MESSAGE)

    record.confirmed_at = datetime.now(UTC)
    record.last_used_step = matched_step
    codes = await replace_recovery_codes(db, current_admin.id)

    revoked_count = 0
    if current_session_id is not None:
        revoked_count = await revoke_other_sessions(
            db, current_admin.id, keep_session_id=current_session_id
        )

    client_ip = request.client.host if request.client else None
    db.add(
        AuditLog(
            actor_admin_id=current_admin.id,
            action="admin.two_factor_enabled",
            resource_type="admin_two_factor",
            resource_id=str(current_admin.id),
            details={"revoked_other_sessions": revoked_count},
            ip_address=client_ip,
        )
    )
    await db.commit()
    return AdminTwoFactorRecoveryCodesResponse(recovery_codes=codes)


@admin_auth_router.post("/two-factor/disable", status_code=status.HTTP_204_NO_CONTENT)
async def disable_two_factor(
    payload: AdminTwoFactorDisableRequest,
    request: Request,
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    current_session_id: Annotated[uuid.UUID | None, Depends(get_current_session_id)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> None:
    """Turn off two-factor sign-in using current password and a TOTP or recovery code."""
    _check_account_two_factor_rate_limit(current_admin.id, "disable")
    if not verify_password(payload.password, current_admin.password_hash):
        raise UnauthorizedError("Incorrect password.")

    record = await db.scalar(
        select(AdminTwoFactor)
        .where(AdminTwoFactor.admin_user_id == current_admin.id)
        .with_for_update()
    )
    if record is None or record.confirmed_at is None:
        raise ConflictError("Two-factor sign-in is not turned on.")

    valid = await consume_totp_code(db, record, payload.code)
    if not valid:
        valid = await consume_recovery_code(db, current_admin.id, payload.code)
    if not valid:
        raise UnauthorizedError(TWO_FACTOR_WRONG_CODE_MESSAGE)

    await clear_two_factor(db, current_admin.id)
    revoked_count = 0
    if current_session_id is not None:
        revoked_count = await revoke_other_sessions(
            db, current_admin.id, keep_session_id=current_session_id
        )

    client_ip = request.client.host if request.client else None
    db.add(
        AuditLog(
            actor_admin_id=current_admin.id,
            action="admin.two_factor_disabled",
            resource_type="admin_two_factor",
            resource_id=str(current_admin.id),
            details={"revoked_other_sessions": revoked_count},
            ip_address=client_ip,
        )
    )
    await db.commit()


@admin_auth_router.post(
    "/two-factor/recovery-codes", response_model=AdminTwoFactorRecoveryCodesResponse
)
async def regenerate_two_factor_recovery_codes(
    payload: AdminTwoFactorRegenerateRequest,
    request: Request,
    response: Response,
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AdminTwoFactorRecoveryCodesResponse:
    """Replace all recovery codes after verifying current password and a live TOTP code."""
    _forbid_caching(response)
    _check_account_two_factor_rate_limit(current_admin.id, "recovery")
    if not verify_password(payload.password, current_admin.password_hash):
        raise UnauthorizedError("Incorrect password.")

    record = await db.scalar(
        select(AdminTwoFactor)
        .where(AdminTwoFactor.admin_user_id == current_admin.id)
        .with_for_update()
    )
    if record is None or record.confirmed_at is None:
        raise ConflictError("Two-factor sign-in is not turned on.")

    if not await consume_totp_code(db, record, payload.code):
        raise UnauthorizedError(TWO_FACTOR_WRONG_CODE_MESSAGE)

    codes = await replace_recovery_codes(db, current_admin.id)
    client_ip = request.client.host if request.client else None
    db.add(
        AuditLog(
            actor_admin_id=current_admin.id,
            action="admin.two_factor_recovery_codes_regenerated",
            resource_type="admin_two_factor",
            resource_id=str(current_admin.id),
            details={},
            ip_address=client_ip,
        )
    )
    await db.commit()
    return AdminTwoFactorRecoveryCodesResponse(recovery_codes=codes)



@admin_auth_router.post("/password", status_code=status.HTTP_204_NO_CONTENT)
async def change_own_password(
    payload: AdminPasswordChangeRequest,
    request: Request,
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    current_session_id: Annotated[uuid.UUID | None, Depends(get_current_session_id)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> None:
    """Change the caller's own password and sign out every other device."""
    _check_account_two_factor_rate_limit(current_admin.id, "password")
    if not verify_password(payload.current_password, current_admin.password_hash):
        raise UnauthorizedError("Incorrect current password.")
    if payload.new_password == payload.current_password:
        raise ConflictError("Choose a new password that differs from the current one.")

    current_admin.password_hash = hash_password(payload.new_password)
    details: dict[str, int | bool]
    if current_session_id is not None:
        revoked_count = await revoke_other_sessions(
            db, current_admin.id, keep_session_id=current_session_id
        )
        details = {"revoked_other_sessions": revoked_count}
    else:
        # A token without a session id cannot be told apart from the others: end them all.
        await revoke_sessions(db, current_admin.id)
        details = {"revoked_all_sessions": True}

    client_ip = request.client.host if request.client else None
    db.add(
        AuditLog(
            actor_admin_id=current_admin.id,
            action="admin.password_changed",
            resource_type="admin_user",
            resource_id=str(current_admin.id),
            details=details,
            ip_address=client_ip,
        )
    )
    await db.commit()
