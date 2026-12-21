"""Hidden "platform admin": invisible to the Team UI/APIs, DevOps-only, masked in audit.

The platform admin is a hidden Super Admin with the can_view_devops flag, created only
through scripts.create_admin. These tests pin the three guarantees it must keep:
it never appears in team management, it is the only account that may read DevOps
telemetry, and its identity is never exposed in the audit log.
"""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token, hash_password
from app.models import AdminRoleSlug, AdminUser, AuditLog
from app.services.admin_auth import ensure_default_roles
from scripts.create_admin import create_or_update_admin

PASSWORD = "PlatformOwnerPass123!"


async def _make(
    db: AsyncSession,
    role_slug: AdminRoleSlug,
    *,
    email: str | None = None,
    hidden: bool = False,
    can_view_devops: bool = False,
) -> tuple[AdminUser, dict[str, str]]:
    roles = await ensure_default_roles(db)
    role = roles[role_slug.value]
    user = AdminUser(
        email=email or f"{role_slug.value}-{uuid.uuid4().hex[:6]}@rawescape.in",
        full_name="Hidden Owner" if hidden else role.name,
        password_hash=hash_password(PASSWORD),
        role_id=role.id,
        is_active=True,
        is_hidden=hidden,
        can_view_devops=can_view_devops,
    )
    db.add(user)
    await db.commit()
    token, _ = create_access_token(
        subject=str(user.id), role=role.slug, permissions=list(role.permissions or [])
    )
    return user, {"Authorization": f"Bearer {token}"}


@pytest.mark.asyncio
async def test_hidden_admin_absent_from_team_listing_and_payroll(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, sa = await _make(db_session, AdminRoleSlug.SUPER_ADMIN)
    hidden, _ = await _make(
        db_session, AdminRoleSlug.SUPER_ADMIN, hidden=True, can_view_devops=True
    )

    staff = await client.get("/api/admin/team", headers=sa)
    assert staff.status_code == 200
    ids = {row["id"] for row in staff.json()}
    assert str(hidden.id) not in ids

    payroll = await client.get("/api/admin/team/payroll", headers=sa)
    assert payroll.status_code == 200
    assert str(hidden.id) not in {line["staffId"] for line in payroll.json()["lines"]}


@pytest.mark.asyncio
async def test_hidden_admin_cannot_be_managed_through_team_api(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, sa = await _make(db_session, AdminRoleSlug.SUPER_ADMIN)
    hidden, _ = await _make(db_session, AdminRoleSlug.SUPER_ADMIN, hidden=True)

    # Update, two-factor reset and payout all treat the hidden account as not found.
    assert (
        await client.patch(
            f"/api/admin/team/{hidden.id}", headers=sa, json={"isActive": False}
        )
    ).status_code == 404
    assert (
        await client.post(f"/api/admin/team/{hidden.id}/reset-two-factor", headers=sa)
    ).status_code == 404
    assert (
        await client.post(
            f"/api/admin/team/{hidden.id}/payouts", headers=sa, json={"month": "2026-01"}
        )
    ).status_code == 404

    # It is untouched in the database.
    refreshed = await db_session.get(AdminUser, hidden.id)
    assert refreshed is not None and refreshed.is_active is True


@pytest.mark.asyncio
async def test_last_visible_super_admin_is_protected_despite_hidden_owner(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    # One visible super admin plus a hidden one: the visible one still cannot be demoted.
    visible, sa = await _make(db_session, AdminRoleSlug.SUPER_ADMIN)
    await _make(db_session, AdminRoleSlug.SUPER_ADMIN, hidden=True)

    res = await client.patch(
        f"/api/admin/team/{visible.id}", headers=sa, json={"role": "operations_manager"}
    )
    assert res.status_code == 409


@pytest.mark.asyncio
async def test_only_devops_flag_unlocks_telemetry(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, plain_super = await _make(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, owner = await _make(
        db_session, AdminRoleSlug.SUPER_ADMIN, hidden=True, can_view_devops=True
    )

    assert (await client.get("/api/system/telemetry", headers=plain_super)).status_code == 403
    assert (await client.get("/api/system/telemetry", headers=owner)).status_code == 200


@pytest.mark.asyncio
async def test_profile_exposes_devops_flag(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, plain = await _make(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, owner = await _make(db_session, AdminRoleSlug.SUPER_ADMIN, can_view_devops=True)

    assert (await client.get("/api/admin/auth/me", headers=plain)).json()["canViewDevops"] is False
    assert (await client.get("/api/admin/auth/me", headers=owner)).json()["canViewDevops"] is True


@pytest.mark.asyncio
async def test_hidden_admin_is_masked_in_audit_log(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    hidden, _ = await _make(db_session, AdminRoleSlug.SUPER_ADMIN, hidden=True)
    _, sa = await _make(db_session, AdminRoleSlug.SUPER_ADMIN)

    # A real audit row attributed to the hidden account.
    db_session.add(
        AuditLog(
            actor_admin_id=hidden.id,
            action="settings.updated",
            resource_type="site_settings",
            resource_id="global",
            details={},
        )
    )
    await db_session.commit()

    logs = await client.get("/api/admin/audit-logs", headers=sa)
    assert logs.status_code == 200
    masked = [e for e in logs.json() if e["action"] == "settings.updated"]
    assert len(masked) == 1
    entry = masked[0]
    assert entry["actorName"] == "Platform admin"
    assert entry["actorRole"] is None
    assert entry["actorAdminId"] is None  # the real id is never exposed

    # The database still holds the true actor for integrity.
    row = (
        await db_session.execute(
            select(AuditLog).where(AuditLog.action == "settings.updated")
        )
    ).scalar_one()
    assert row.actor_admin_id == hidden.id


@pytest.mark.asyncio
async def test_cli_platform_admin_creates_hidden_devops_super_admin(
    db_session: AsyncSession,
) -> None:
    user, created = await create_or_update_admin(
        db_session,
        email="owner@rawescape.in",
        full_name="Platform Owner",
        password=PASSWORD,
        role_slug=AdminRoleSlug.SUPER_ADMIN,
        hidden=True,
        can_view_devops=True,
    )
    assert created is True
    assert user.is_hidden is True
    assert user.can_view_devops is True
    roles = await ensure_default_roles(db_session)
    assert user.role_id == roles[AdminRoleSlug.SUPER_ADMIN.value].id
