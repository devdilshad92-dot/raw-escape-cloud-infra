import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token, hash_password
from app.models import AdminRoleSlug, AdminSession, AdminUser, AuditLog
from app.services.admin_auth import ensure_default_roles


async def _create_admin(
    db: AsyncSession,
    *,
    email: str,
    password: str,
    role_slug: AdminRoleSlug = AdminRoleSlug.OPERATIONS_MANAGER,
) -> AdminUser:
    roles = await ensure_default_roles(db)
    admin = AdminUser(
        email=email,
        full_name="Test Staff",
        password_hash=hash_password(password),
        role_id=roles[role_slug.value].id,
        is_active=True,
    )
    db.add(admin)
    await db.commit()
    await db.refresh(admin)
    return admin


async def _login_with_ua(
    client: AsyncClient,
    *,
    email: str,
    password: str,
    user_agent: str,
) -> tuple[str, list[dict[str, object]]]:
    res = await client.post(
        "/api/admin/auth/login",
        json={"email": email, "password": password},
        headers={"user-agent": user_agent},
    )
    assert res.status_code == 200
    token = res.json()["accessToken"]
    listing = await client.get(
        "/api/admin/auth/sessions",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert listing.status_code == 200
    return token, listing.json()["sessions"]


@pytest.mark.asyncio
async def test_list_sessions_filters_and_hides_raw_ua_or_ip(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    alice = await _create_admin(
        db_session,
        email="alice.sessions@rawescape.in",
        password="AlicePassword123!",
        role_slug=AdminRoleSlug.CONTENT_MANAGER,
    )
    bob = await _create_admin(
        db_session,
        email="bob.sessions@rawescape.in",
        password="BobPassword123!",
        role_slug=AdminRoleSlug.FINANCE_MANAGER,
    )

    now = datetime.now(UTC)
    expired_session = AdminSession(
        id=uuid.uuid4(),
        admin_user_id=alice.id,
        created_at=now - timedelta(days=10),
        last_used_at=now - timedelta(days=9),
        expires_at=now - timedelta(minutes=1),
        user_agent="Mozilla/5.0 (Windows NT 10.0) Chrome/120.0.0.0",
    )
    revoked_session = AdminSession(
        id=uuid.uuid4(),
        admin_user_id=alice.id,
        created_at=now - timedelta(days=2),
        last_used_at=now - timedelta(days=1),
        expires_at=now + timedelta(days=5),
        revoked_at=now - timedelta(hours=1),
        user_agent="Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari/605.1.15",
    )
    older_live = AdminSession(
        id=uuid.uuid4(),
        admin_user_id=alice.id,
        created_at=now - timedelta(hours=5),
        last_used_at=now - timedelta(hours=3),
        expires_at=now + timedelta(days=7),
        user_agent="Mozilla/5.0 (X11; Linux x86_64) Firefox/121.0",
    )
    bob_session = AdminSession(
        id=uuid.uuid4(),
        admin_user_id=bob.id,
        created_at=now - timedelta(hours=1),
        last_used_at=now - timedelta(minutes=5),
        expires_at=now + timedelta(days=7),
        user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) CriOS/120.0",
    )
    db_session.add_all([expired_session, revoked_session, older_live, bob_session])
    await db_session.commit()

    raw_ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_2) AppleWebKit/537.36 Chrome/122.0.0.0"
    alice_token, sessions = await _login_with_ua(
        client,
        email="alice.sessions@rawescape.in",
        password="AlicePassword123!",
        user_agent=raw_ua,
    )
    assert alice_token
    ids = [s["id"] for s in sessions]
    assert str(expired_session.id) not in ids
    assert str(revoked_session.id) not in ids
    assert str(bob_session.id) not in ids
    assert str(older_live.id) in ids
    assert len(sessions) == 2

    # Newest last-used first: current login is first, older_live is second.
    assert sessions[0]["current"] is True
    assert sessions[0]["deviceLabel"] == "Chrome on macOS"
    assert sessions[1]["current"] is False
    assert sessions[1]["id"] == str(older_live.id)
    assert sessions[1]["deviceLabel"] == "Firefox on Linux"

    # Never expose raw user-agent or IP address in the response.
    for row in sessions:
        assert set(row.keys()) == {"id", "createdAt", "lastUsedAt", "deviceLabel", "current"}
        assert raw_ua not in str(row)
        assert "127.0.0.1" not in str(row)


@pytest.mark.asyncio
async def test_revoke_single_session_rules_and_immediate_401(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    alice = await _create_admin(
        db_session,
        email="alice.revoke@rawescape.in",
        password="AlicePassword123!",
        role_slug=AdminRoleSlug.TREK_LEADER,
    )
    await _create_admin(
        db_session,
        email="bob.revoke@rawescape.in",
        password="BobPassword123!",
        role_slug=AdminRoleSlug.TREK_LEADER,
    )

    token_a, sessions_a = await _login_with_ua(
        client,
        email="alice.revoke@rawescape.in",
        password="AlicePassword123!",
        user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1",
    )
    current_a_id = next(s["id"] for s in sessions_a if s["current"])

    token_b, sessions_b = await _login_with_ua(
        client,
        email="alice.revoke@rawescape.in",
        password="AlicePassword123!",
        user_agent="Mozilla/5.0 (Linux; Android 14) Chrome/120.0.0.0",
    )
    session_b_id = next(s["id"] for s in sessions_b if s["current"])

    _, bob_sessions = await _login_with_ua(
        client,
        email="bob.revoke@rawescape.in",
        password="BobPassword123!",
        user_agent="Mozilla/5.0 (Windows NT 10.0) Edg/120.0.0.0",
    )
    bob_session_id = next(s["id"] for s in bob_sessions if s["current"])

    headers_a = {"Authorization": f"Bearer {token_a}"}

    # Revoking own current session returns 409.
    res_self = await client.delete(f"/api/admin/auth/sessions/{current_a_id}", headers=headers_a)
    assert res_self.status_code == 409
    assert "sign out" in res_self.json()["error"]["message"].lower()

    # Revoking another person's session returns 404.
    res_bob = await client.delete(f"/api/admin/auth/sessions/{bob_session_id}", headers=headers_a)
    assert res_bob.status_code == 404

    # Revoking an expired or already-revoked session returns 404.
    now = datetime.now(UTC)
    expired = AdminSession(
        id=uuid.uuid4(),
        admin_user_id=alice.id,
        created_at=now - timedelta(days=5),
        last_used_at=now - timedelta(days=4),
        expires_at=now - timedelta(seconds=10),
    )
    revoked = AdminSession(
        id=uuid.uuid4(),
        admin_user_id=alice.id,
        created_at=now - timedelta(days=2),
        last_used_at=now - timedelta(days=1),
        expires_at=now + timedelta(days=5),
        revoked_at=now - timedelta(minutes=5),
    )
    db_session.add_all([expired, revoked])
    await db_session.commit()

    assert (
        await client.delete(f"/api/admin/auth/sessions/{expired.id}", headers=headers_a)
    ).status_code == 404
    assert (
        await client.delete(f"/api/admin/auth/sessions/{revoked.id}", headers=headers_a)
    ).status_code == 404

    # Revoking own other live session succeeds and immediately invalidates its access token.
    res_del = await client.delete(f"/api/admin/auth/sessions/{session_b_id}", headers=headers_a)
    assert res_del.status_code == 204

    res_me_b = await client.get(
        "/api/admin/auth/me",
        headers={"Authorization": f"Bearer {token_b}"},
    )
    assert res_me_b.status_code == 401

    # Second delete returns 404.
    assert (
        await client.delete(f"/api/admin/auth/sessions/{session_b_id}", headers=headers_a)
    ).status_code == 404

    # Audit log recorded.
    audit = await db_session.scalar(
        select(AuditLog).where(
            AuditLog.actor_admin_id == alice.id,
            AuditLog.action == "admin.session_revoked",
            AuditLog.resource_id == session_b_id,
        )
    )
    assert audit is not None


@pytest.mark.asyncio
async def test_revoke_other_sessions_keeps_current_and_audits(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    alice = await _create_admin(
        db_session,
        email="alice.others@rawescape.in",
        password="AlicePassword123!",
        role_slug=AdminRoleSlug.SUPER_ADMIN,
    )

    token_1, _ = await _login_with_ua(
        client,
        email="alice.others@rawescape.in",
        password="AlicePassword123!",
        user_agent="Mozilla/5.0 (Windows NT 10.0) Chrome/120.0.0.0",
    )
    token_2, _ = await _login_with_ua(
        client,
        email="alice.others@rawescape.in",
        password="AlicePassword123!",
        user_agent="Mozilla/5.0 (iPad; CPU OS 17_0) Safari/604.1",
    )
    token_3, _ = await _login_with_ua(
        client,
        email="alice.others@rawescape.in",
        password="AlicePassword123!",
        user_agent="Mozilla/5.0 (X11; Linux x86_64) Firefox/121.0",
    )

    res = await client.post(
        "/api/admin/auth/sessions/revoke-others",
        headers={"Authorization": f"Bearer {token_3}"},
    )
    assert res.status_code == 200
    assert res.json() == {"revokedCount": 2}

    # Current session stays valid.
    assert (
        await client.get(
            "/api/admin/auth/me",
            headers={"Authorization": f"Bearer {token_3}"},
        )
    ).status_code == 200

    # Other sessions are rejected immediately.
    assert (
        await client.get(
            "/api/admin/auth/me",
            headers={"Authorization": f"Bearer {token_1}"},
        )
    ).status_code == 401
    assert (
        await client.get(
            "/api/admin/auth/me",
            headers={"Authorization": f"Bearer {token_2}"},
        )
    ).status_code == 401

    audit = await db_session.scalar(
        select(AuditLog).where(
            AuditLog.actor_admin_id == alice.id,
            AuditLog.action == "admin.sessions_revoked_others",
        )
    )
    assert audit is not None
    assert audit.details["revoked_count"] == 2

    # Token without a sid claim cannot revoke-others (409).
    sidless_token, _ = create_access_token(
        subject=str(alice.id),
        role=AdminRoleSlug.SUPER_ADMIN.value,
        permissions=["trips:read"],
    )
    assert (
        await client.post(
            "/api/admin/auth/sessions/revoke-others",
            headers={"Authorization": f"Bearer {sidless_token}"},
        )
    ).status_code == 409
