from typing import Annotated

import pytest
from fastapi import Depends, FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_permissions, require_roles
from app.core.config import Settings
from app.core.database import get_db
from app.core.exceptions import register_exception_handlers
from app.core.security import create_access_token, hash_password, verify_password
from app.models import AdminRoleSlug, AdminUser, AuditLog
from app.services.admin_auth import ensure_default_roles


async def _create_admin(
    db: AsyncSession,
    *,
    email: str,
    password: str,
    role_slug: AdminRoleSlug,
    is_active: bool = True,
) -> AdminUser:
    roles = await ensure_default_roles(db)
    admin = AdminUser(
        email=email,
        full_name="Test Admin",
        password_hash=hash_password(password),
        role_id=roles[role_slug.value].id,
        is_active=is_active,
    )
    db.add(admin)
    await db.commit()
    await db.refresh(admin)
    return admin


def test_argon2_password_hashing_and_prod_secret_validation() -> None:
    hashed = hash_password("StrongTrekPass123!")
    assert hashed != "StrongTrekPass123!"
    assert verify_password("StrongTrekPass123!", hashed) is True
    assert verify_password("WrongPass123!", hashed) is False

    with pytest.raises(ValueError, match="JWT_SECRET_KEY"):
        Settings(app_env="production", _env_file=None)


@pytest.mark.asyncio
async def test_admin_login_me_refresh_and_logout_flow(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    admin = await _create_admin(
        db_session,
        email="super@rawescape.in",
        password="SuperSecretPassword1!",
        role_slug=AdminRoleSlug.SUPER_ADMIN,
    )

    login_res = await client.post(
        "/api/admin/auth/login",
        json={"email": "  Super@RawEscape.in ", "password": "SuperSecretPassword1!"},
    )
    assert login_res.status_code == 200
    body = login_res.json()
    assert body["tokenType"] == "bearer"
    assert body["expiresIn"] == 900
    assert body["admin"]["email"] == "super@rawescape.in"
    assert body["admin"]["role"] == "super_admin"
    assert "raw_escape_refresh" in login_res.cookies

    me_res = await client.get(
        "/api/admin/auth/me",
        headers={"Authorization": f"Bearer {body['accessToken']}"},
    )
    assert me_res.status_code == 200
    assert me_res.json()["id"] == str(admin.id)

    refresh_res = await client.post("/api/admin/auth/refresh")
    assert refresh_res.status_code == 200
    assert refresh_res.json()["accessToken"]

    logout_res = await client.post("/api/admin/auth/logout")
    assert logout_res.status_code == 204

    audit = await db_session.scalar(
        select(AuditLog).where(
            AuditLog.actor_admin_id == admin.id,
            AuditLog.action == "admin.login",
        )
    )
    assert audit is not None
    assert "SuperSecretPassword1!" not in str(audit.details)


@pytest.mark.asyncio
async def test_invalid_credentials_and_inactive_admin_rejected(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    await _create_admin(
        db_session,
        email="inactive@rawescape.in",
        password="ValidPassword123!",
        role_slug=AdminRoleSlug.OPERATIONS_MANAGER,
        is_active=False,
    )

    bad_pw = await client.post(
        "/api/admin/auth/login",
        json={"email": "inactive@rawescape.in", "password": "WrongPassword123!"},
    )
    assert bad_pw.status_code == 401
    assert bad_pw.json()["error"]["message"] == "Invalid email or password."

    inactive_res = await client.post(
        "/api/admin/auth/login",
        json={"email": "inactive@rawescape.in", "password": "ValidPassword123!"},
    )
    assert inactive_res.status_code == 401
    assert inactive_res.json()["error"]["message"] == "Invalid email or password."

    unknown_res = await client.post(
        "/api/admin/auth/login",
        json={"email": "nobody@rawescape.in", "password": "ValidPassword123!"},
    )
    assert unknown_res.status_code == 401
    assert unknown_res.json()["error"]["message"] == "Invalid email or password."


@pytest.mark.asyncio
async def test_refresh_rejects_access_token(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    admin = await _create_admin(
        db_session,
        email="ops@rawescape.in",
        password="OpsPassword123!",
        role_slug=AdminRoleSlug.OPERATIONS_MANAGER,
    )
    access_token, _ = create_access_token(
        subject=str(admin.id),
        role=AdminRoleSlug.OPERATIONS_MANAGER.value,
        permissions=["trips:read"],
    )

    res = await client.post("/api/admin/auth/refresh", json={"refreshToken": access_token})
    assert res.status_code == 401


@pytest.mark.asyncio
async def test_login_rate_limiting_returns_429(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    await _create_admin(
        db_session,
        email="ratelimit@rawescape.in",
        password="CorrectPassword123!",
        role_slug=AdminRoleSlug.CONTENT_MANAGER,
    )

    for _ in range(5):
        res = await client.post(
            "/api/admin/auth/login",
            json={"email": "ratelimit@rawescape.in", "password": "WrongPassword123!"},
        )
        assert res.status_code == 401

    blocked = await client.post(
        "/api/admin/auth/login",
        json={"email": "ratelimit@rawescape.in", "password": "CorrectPassword123!"},
    )
    assert blocked.status_code == 429
    assert blocked.json()["error"]["code"] == "rate_limit_exceeded"
    assert int(blocked.headers["Retry-After"]) >= 1


@pytest.mark.asyncio
async def test_rbac_role_and_permission_guards(db_session: AsyncSession) -> None:
    content_admin = await _create_admin(
        db_session,
        email="content@rawescape.in",
        password="ContentPassword123!",
        role_slug=AdminRoleSlug.CONTENT_MANAGER,
    )
    finance_admin = await _create_admin(
        db_session,
        email="finance@rawescape.in",
        password="FinancePassword123!",
        role_slug=AdminRoleSlug.FINANCE_MANAGER,
    )

    rbac_app = FastAPI()
    register_exception_handlers(rbac_app)

    async def override_db():
        yield db_session

    rbac_app.dependency_overrides[get_db] = override_db

    @rbac_app.get("/finance-only")
    async def finance_only(
        _admin: Annotated[AdminUser, Depends(require_roles(AdminRoleSlug.FINANCE_MANAGER))],
    ) -> dict[str, str]:
        return {"ok": "finance"}

    @rbac_app.get("/refunds-perm")
    async def refunds_perm(
        _admin: Annotated[AdminUser, Depends(require_permissions("refunds:write"))],
    ) -> dict[str, str]:
        return {"ok": "refunds"}

    content_token, _ = create_access_token(
        subject=str(content_admin.id),
        role=AdminRoleSlug.CONTENT_MANAGER.value,
        permissions=["trips:write"],
    )
    finance_token, _ = create_access_token(
        subject=str(finance_admin.id),
        role=AdminRoleSlug.FINANCE_MANAGER.value,
        permissions=["refunds:write"],
    )

    async with AsyncClient(
        transport=ASGITransport(app=rbac_app),
        base_url="http://testserver",
    ) as ac:
        unauth = await ac.get("/finance-only")
        assert unauth.status_code == 401

        denied_role = await ac.get(
            "/finance-only",
            headers={"Authorization": f"Bearer {content_token}"},
        )
        assert denied_role.status_code == 403

        denied_perm = await ac.get(
            "/refunds-perm",
            headers={"Authorization": f"Bearer {content_token}"},
        )
        assert denied_perm.status_code == 403

        allowed_role = await ac.get(
            "/finance-only",
            headers={"Authorization": f"Bearer {finance_token}"},
        )
        assert allowed_role.status_code == 200

        allowed_perm = await ac.get(
            "/refunds-perm",
            headers={"Authorization": f"Bearer {finance_token}"},
        )
        assert allowed_perm.status_code == 200

