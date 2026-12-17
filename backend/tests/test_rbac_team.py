"""Role matrix enforcement, deactivated-admin rejection and Team & Roles management."""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token, hash_password
from app.models import AdminRoleSlug, AdminUser, AuditLog
from app.services.admin_auth import ensure_default_roles

R = AdminRoleSlug
DENIED = {401, 403}
_ANY_ID = "00000000-0000-0000-0000-000000000001"


async def _make_admin(
    db: AsyncSession, role_slug: AdminRoleSlug, *, email: str | None = None, active: bool = True
) -> tuple[AdminUser, dict[str, str]]:
    roles = await ensure_default_roles(db)
    role = roles[role_slug.value]
    user = AdminUser(
        email=email or f"{role_slug.value}-{uuid.uuid4().hex[:6]}@rawescape.in",
        full_name=role.name,
        password_hash=hash_password("AdminPass123!"),
        role_id=role.id,
        is_active=active,
    )
    db.add(user)
    await db.commit()
    token, _ = create_access_token(
        subject=str(user.id), role=role.slug, permissions=list(role.permissions or [])
    )
    return user, {"Authorization": f"Bearer {token}"}


async def _call(client: AsyncClient, method: str, path: str, headers: dict[str, str]) -> int:
    body = None if method in {"GET", "DELETE"} else {}
    response = await client.request(method, path, headers=headers, json=body)
    return response.status_code


# (method, path, roles allowed). Super admin is always allowed and checked separately.
MATRIX: list[tuple[str, str, set[AdminRoleSlug]]] = [
    ("GET", "/api/admin/settings", {R.CONTENT_MANAGER}),
    ("GET", "/api/admin/reviews", {R.CONTENT_MANAGER}),
    ("GET", "/api/admin/social-gallery", {R.CONTENT_MANAGER}),
    ("GET", "/api/admin/faqs", {R.CONTENT_MANAGER}),
    ("GET", "/api/admin/questions", {R.CONTENT_MANAGER, R.OPERATIONS_MANAGER}),
    ("GET", "/api/admin/trips", {R.CONTENT_MANAGER, R.OPERATIONS_MANAGER, R.TREK_LEADER}),
    ("DELETE", f"/api/admin/trips/{_ANY_ID}", set()),
    ("GET", "/api/admin/batches", {R.OPERATIONS_MANAGER, R.FINANCE_MANAGER, R.TREK_LEADER}),
    ("GET", "/api/admin/bookings", {R.OPERATIONS_MANAGER, R.FINANCE_MANAGER, R.TREK_LEADER}),
    ("GET", "/api/admin/bookings/export.xlsx", {R.OPERATIONS_MANAGER, R.FINANCE_MANAGER}),
    (
        "GET",
        f"/api/admin/bookings/{_ANY_ID}/travelers/{_ANY_ID}/id-photo-url",
        {R.OPERATIONS_MANAGER},
    ),
    ("POST", "/api/admin/bookings/offline", {R.OPERATIONS_MANAGER, R.TREK_LEADER}),
    ("PATCH", f"/api/admin/bookings/{_ANY_ID}/check-in", {R.OPERATIONS_MANAGER, R.TREK_LEADER}),
    (
        "PATCH",
        f"/api/admin/bookings/{_ANY_ID}/forest-permit",
        {R.OPERATIONS_MANAGER, R.TREK_LEADER},
    ),
    (
        "POST",
        f"/api/admin/bookings/{_ANY_ID}/balance-payment",
        {R.OPERATIONS_MANAGER, R.FINANCE_MANAGER, R.TREK_LEADER},
    ),
    ("PATCH", f"/api/admin/bookings/{_ANY_ID}/status", {R.OPERATIONS_MANAGER}),
    ("POST", f"/api/admin/bookings/{_ANY_ID}/refund", {R.FINANCE_MANAGER}),
    ("GET", "/api/admin/finance/pnl", {R.FINANCE_MANAGER}),
    ("POST", "/api/admin/finance/entries", {R.OPERATIONS_MANAGER, R.FINANCE_MANAGER}),
    ("GET", "/api/admin/promo-codes", {R.OPERATIONS_MANAGER, R.FINANCE_MANAGER}),
    ("GET", "/api/admin/leads", {R.OPERATIONS_MANAGER}),
    ("GET", "/api/admin/waitlist", {R.OPERATIONS_MANAGER}),
    ("GET", "/api/admin/audit-logs", set()),
    ("GET", "/api/admin/team", set()),
    ("POST", "/api/admin/team", set()),
    ("PATCH", f"/api/admin/team/{_ANY_ID}", set()),
]


@pytest.mark.asyncio
async def test_role_matrix_is_enforced_server_side(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = {role: (await _make_admin(db_session, role))[1] for role in AdminRoleSlug}
    failures: list[str] = []
    for method, path, allowed in MATRIX:
        for role in AdminRoleSlug:
            code = await _call(client, method, path, headers[role])
            should_pass = role == R.SUPER_ADMIN or role in allowed
            if should_pass and code in DENIED:
                failures.append(f"{role} {method} {path} -> {code}, expected access")
            if not should_pass and code != 403:
                failures.append(f"{role} {method} {path} -> {code}, expected 403")
    assert not failures, "\n".join(failures)


@pytest.mark.asyncio
async def test_matrix_routes_reject_anonymous(client: AsyncClient) -> None:
    for method, path, _ in MATRIX:
        assert await _call(client, method, path, {}) == 401, path


@pytest.mark.asyncio
async def test_operations_manager_cannot_log_overheads_or_margins(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _make_admin(db_session, R.OPERATIONS_MANAGER)
    for kind in ("OVERHEAD", "MARGIN"):
        response = await client.post(
            "/api/admin/finance/entries",
            headers=ops,
            json={"kind": kind, "category": "OTHER", "amountInr": "1000"},
        )
        assert response.status_code == 403, response.text


@pytest.mark.asyncio
async def test_finance_manager_can_log_monthly_overhead(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, fin = await _make_admin(db_session, R.FINANCE_MANAGER)
    pnl = await client.get("/api/admin/finance/pnl", headers=fin)
    assert pnl.status_code == 200
    created = await client.post(
        "/api/admin/finance/entries",
        headers=fin,
        json={"kind": "OVERHEAD", "category": "SALARY", "amountInr": "25000"},
    )
    assert created.status_code == 201, created.text


@pytest.mark.asyncio
async def test_deactivated_admin_is_rejected_immediately(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    user, headers = await _make_admin(db_session, R.OPERATIONS_MANAGER)
    assert (await client.get("/api/admin/bookings", headers=headers)).status_code == 200

    user.is_active = False
    await db_session.commit()
    assert (await client.get("/api/admin/bookings", headers=headers)).status_code == 401
    assert (await client.get("/api/admin/auth/me", headers=headers)).status_code == 401


@pytest.mark.asyncio
async def test_login_payload_includes_role_and_active_flag(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _make_admin(db_session, R.TREK_LEADER, email="leader@rawescape.in")
    response = await client.post(
        "/api/admin/auth/login",
        json={"email": "leader@rawescape.in", "password": "AdminPass123!"},
    )
    assert response.status_code == 200
    profile = response.json()["admin"]
    assert profile["role"] == "trek_leader"
    assert profile["isActive"] is True


@pytest.mark.asyncio
async def test_suspended_staff_cannot_log_in(client: AsyncClient, db_session: AsyncSession) -> None:
    await _make_admin(db_session, R.FINANCE_MANAGER, email="gone@rawescape.in", active=False)
    response = await client.post(
        "/api/admin/auth/login",
        json={"email": "gone@rawescape.in", "password": "AdminPass123!"},
    )
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_super_admin_manages_team_with_audit_trail(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, sa = await _make_admin(db_session, R.SUPER_ADMIN)

    roles = await client.get("/api/admin/team/roles", headers=sa)
    assert {r["slug"] for r in roles.json()} == {r.value for r in AdminRoleSlug}

    created = await client.post(
        "/api/admin/team",
        headers=sa,
        json={
            "fullName": "  Arun   Leader ",
            "email": "Arun@RawEscape.in",
            "role": "trek_leader",
            "password": "GroundCrew2026!",
        },
    )
    assert created.status_code == 201, created.text
    staff = created.json()
    assert staff["fullName"] == "Arun Leader"
    assert staff["email"] == "arun@rawescape.in"
    assert staff["role"] == "trek_leader"
    assert staff["isActive"] is True
    assert "password" not in staff and "passwordHash" not in staff

    duplicate = await client.post(
        "/api/admin/team",
        headers=sa,
        json={
            "fullName": "Dup",
            "email": "arun@rawescape.in",
            "role": "content_manager",
            "password": "GroundCrew2026!",
        },
    )
    assert duplicate.status_code == 409

    weak = await client.post(
        "/api/admin/team",
        headers=sa,
        json={
            "fullName": "W",
            "email": "w@rawescape.in",
            "role": "trek_leader",
            "password": "short",
        },
    )
    assert weak.status_code == 422

    staff_id = staff["id"]
    promoted = await client.patch(
        f"/api/admin/team/{staff_id}", headers=sa, json={"role": "operations_manager"}
    )
    assert promoted.json()["role"] == "operations_manager"

    suspended = await client.patch(
        f"/api/admin/team/{staff_id}", headers=sa, json={"isActive": False}
    )
    assert suspended.json()["isActive"] is False
    login = await client.post(
        "/api/admin/auth/login",
        json={"email": "arun@rawescape.in", "password": "GroundCrew2026!"},
    )
    assert login.status_code == 401

    reset = await client.patch(
        f"/api/admin/team/{staff_id}",
        headers=sa,
        json={"isActive": True, "password": "NewGroundPass2026!"},
    )
    assert reset.status_code == 200
    login = await client.post(
        "/api/admin/auth/login",
        json={"email": "arun@rawescape.in", "password": "NewGroundPass2026!"},
    )
    assert login.status_code == 200

    listing = await client.get("/api/admin/team", headers=sa)
    assert any(row["email"] == "arun@rawescape.in" for row in listing.json())

    actions = set(
        (
            await db_session.execute(
                select(AuditLog.action).where(AuditLog.resource_type == "admin_user")
            )
        ).scalars()
    )
    assert {
        "team.staff_created",
        "team.role_changed",
        "team.staff_suspended",
        "team.staff_updated",
    } <= actions
    details = (
        await db_session.execute(
            select(AuditLog.details).where(AuditLog.action == "team.staff_updated")
        )
    ).scalar_one()
    assert details["password_reset"] is True
    assert "NewGroundPass2026!" not in str(details)


@pytest.mark.asyncio
async def test_last_active_super_admin_cannot_be_demoted_or_suspended(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    owner, sa = await _make_admin(db_session, R.SUPER_ADMIN)
    owner_id = str(owner.id)

    demote = await client.patch(
        f"/api/admin/team/{owner_id}", headers=sa, json={"role": "content_manager"}
    )
    assert demote.status_code == 409
    suspend = await client.patch(
        f"/api/admin/team/{owner_id}", headers=sa, json={"isActive": False}
    )
    assert suspend.status_code == 409

    # An inactive super admin does not count as a fallback.
    await _make_admin(db_session, R.SUPER_ADMIN, active=False)
    again = await client.patch(f"/api/admin/team/{owner_id}", headers=sa, json={"isActive": False})
    assert again.status_code == 409

    second = await client.post(
        "/api/admin/team",
        headers=sa,
        json={
            "fullName": "Co Owner",
            "email": "co@rawescape.in",
            "role": "super_admin",
            "password": "CoOwnerPass2026!",
        },
    )
    assert second.status_code == 201
    demote = await client.patch(
        f"/api/admin/team/{owner_id}", headers=sa, json={"role": "finance_manager"}
    )
    assert demote.status_code == 200
    assert demote.json()["role"] == "finance_manager"
    # The demoted caller loses team access on the very next request.
    assert (await client.get("/api/admin/team", headers=sa)).status_code == 403


@pytest.mark.asyncio
async def test_unknown_staff_member_returns_404(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, sa = await _make_admin(db_session, R.SUPER_ADMIN)
    response = await client.patch(f"/api/admin/team/{_ANY_ID}", headers=sa, json={"isActive": True})
    assert response.status_code == 404


@pytest.mark.asyncio
async def test_operations_manager_has_batch_finance_only_until_override_granted(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    from tests.test_offline_bookings_and_exports import _seed_trip_and_batch

    _, batch = await _seed_trip_and_batch(db_session, total_seats=10, price_inr=3000)
    ops_user, ops = await _make_admin(db_session, R.OPERATIONS_MANAGER)
    _, sa = await _make_admin(db_session, R.SUPER_ADMIN)

    assert (await client.get("/api/admin/finance/pnl", headers=ops)).status_code == 403

    ledger = await client.get(f"/api/admin/finance/batches/{batch.id}", headers=ops)
    assert ledger.status_code == 200, ledger.text

    expense = await client.post(
        "/api/admin/finance/entries",
        headers=ops,
        json={
            "kind": "EXPENSE",
            "category": "LOCAL_GUIDE",
            "amountInr": 1500,
            "batchId": str(batch.id),
        },
    )
    assert expense.status_code == 201, expense.text

    granted = await client.patch(
        f"/api/admin/team/{ops_user.id}",
        headers=sa,
        json={"permissionOverrides": {"can_manage_expenses": True}},
    )
    assert granted.status_code == 200, granted.text

    pnl = await client.get("/api/admin/finance/pnl", headers=ops)
    assert pnl.status_code == 200, pnl.text
