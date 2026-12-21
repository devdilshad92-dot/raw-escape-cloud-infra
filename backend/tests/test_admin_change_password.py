"""Tests for a signed-in administrator changing their own password."""

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token, hash_password, verify_password
from app.models import AdminRoleSlug, AdminSession, AdminUser, AuditLog
from app.services.admin_auth import ensure_default_roles

OLD = "StrongStaffPass123!"
NEW = "BrandNewPassword456!"


async def _make_admin(db: AsyncSession, email: str) -> AdminUser:
    roles = await ensure_default_roles(db)
    admin = AdminUser(
        email=email,
        full_name="Password Tester",
        password_hash=hash_password(OLD),
        role_id=roles[AdminRoleSlug.CONTENT_MANAGER.value].id,
        is_active=True,
    )
    db.add(admin)
    await db.commit()
    await db.refresh(admin)
    return admin


async def _login(client: AsyncClient, email: str, password: str = OLD):
    return await client.post("/api/admin/auth/login", json={"email": email, "password": password})


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.asyncio
async def test_change_password_keeps_this_device_and_ends_the_others(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await _make_admin(db_session, "pw-change@rawescape.in")
    first = (await _login(client, admin.email)).json()
    second = (await _login(client, admin.email)).json()

    res = await client.post(
        "/api/admin/auth/password",
        json={"currentPassword": OLD, "newPassword": NEW},
        headers=_auth(second["accessToken"]),
    )
    assert res.status_code == 204

    await db_session.refresh(admin)
    assert verify_password(NEW, admin.password_hash)
    assert not verify_password(OLD, admin.password_hash)

    # This device stays signed in; the other one is ended.
    assert (
        await client.get("/api/admin/auth/me", headers=_auth(second["accessToken"]))
    ).status_code == 200
    assert (
        await client.get("/api/admin/auth/me", headers=_auth(first["accessToken"]))
    ).status_code == 401

    assert (await _login(client, admin.email, OLD)).status_code == 401
    assert (await _login(client, admin.email, NEW)).status_code == 200

    audit = (
        await db_session.execute(
            select(AuditLog).where(AuditLog.action == "admin.password_changed")
        )
    ).scalar_one()
    assert audit.actor_admin_id == admin.id
    assert audit.details == {"revoked_other_sessions": 1}
    # Neither password ends up in the audit trail.
    assert OLD not in str(audit.details) and NEW not in str(audit.details)


@pytest.mark.asyncio
async def test_wrong_current_password_changes_nothing(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await _make_admin(db_session, "pw-wrong@rawescape.in")
    token = (await _login(client, admin.email)).json()["accessToken"]

    res = await client.post(
        "/api/admin/auth/password",
        json={"currentPassword": "not-my-password", "newPassword": NEW},
        headers=_auth(token),
    )
    assert res.status_code == 401
    await db_session.refresh(admin)
    assert verify_password(OLD, admin.password_hash)
    assert (await client.get("/api/admin/auth/me", headers=_auth(token))).status_code == 200


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("new_password", "expected"),
    [("short-pass", 422), ("x" * 129, 422), (OLD, 409)],
)
async def test_rejects_weak_overlong_or_unchanged_password(
    client: AsyncClient, db_session: AsyncSession, new_password: str, expected: int
) -> None:
    admin = await _make_admin(db_session, f"pw-weak-{expected}-{len(new_password)}@rawescape.in")
    token = (await _login(client, admin.email)).json()["accessToken"]
    res = await client.post(
        "/api/admin/auth/password",
        json={"currentPassword": OLD, "newPassword": new_password},
        headers=_auth(token),
    )
    assert res.status_code == expected
    await db_session.refresh(admin)
    assert verify_password(OLD, admin.password_hash)


@pytest.mark.asyncio
async def test_requires_sign_in(client: AsyncClient) -> None:
    res = await client.post(
        "/api/admin/auth/password", json={"currentPassword": OLD, "newPassword": NEW}
    )
    assert res.status_code == 401


@pytest.mark.asyncio
async def test_token_without_session_id_ends_every_session(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await _make_admin(db_session, "pw-nosid@rawescape.in")
    await _login(client, admin.email)
    legacy_token, _ = create_access_token(
        subject=str(admin.id), role=AdminRoleSlug.CONTENT_MANAGER.value, permissions=[]
    )

    res = await client.post(
        "/api/admin/auth/password",
        json={"currentPassword": OLD, "newPassword": NEW},
        headers=_auth(legacy_token),
    )
    assert res.status_code == 204
    live = (
        (
            await db_session.execute(
                select(AdminSession).where(
                    AdminSession.admin_user_id == admin.id, AdminSession.revoked_at.is_(None)
                )
            )
        )
        .scalars()
        .all()
    )
    assert live == []


@pytest.mark.asyncio
async def test_repeated_wrong_guesses_are_rate_limited(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await _make_admin(db_session, "pw-ratelimit@rawescape.in")
    token = (await _login(client, admin.email)).json()["accessToken"]
    statuses = []
    for _ in range(6):
        res = await client.post(
            "/api/admin/auth/password",
            json={"currentPassword": "wrong-guess", "newPassword": NEW},
            headers=_auth(token),
        )
        statuses.append(res.status_code)
    assert statuses[:5] == [401] * 5
    assert statuses[5] == 429
