"""Tests for RFC 6238 TOTP, two-factor login, account management, and super-admin reset."""

import time
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import (
    create_access_token,
    create_two_factor_challenge_token,
    hash_password,
)
from app.models import (
    AdminNotification,
    AdminRoleSlug,
    AdminSession,
    AdminTwoFactor,
    AdminUser,
    AuditLog,
)
from app.services.admin_auth import ensure_default_roles
from app.services.two_factor import (
    TOTP_PERIOD_SECONDS,
    compute_totp_at_step,
    derive_totp_secret,
    verify_totp_code,
)

# RFC 6238 Appendix B test vectors for SHA-1 (seed = b"12345678901234567890", 6 digits).
_RFC6238_SHA1_SECRET = b"12345678901234567890"
_RFC6238_SHA1_VECTORS = [
    (59, "287082"),
    (1111111109, "081804"),
    (1111111111, "050471"),
    (1234567890, "005924"),
    (2000000000, "279037"),
    (20000000000, "353130"),
]


@pytest.mark.parametrize(("timestamp", "expected_code"), _RFC6238_SHA1_VECTORS)
def test_rfc6238_sha1_vectors(timestamp: int, expected_code: str) -> None:
    step = timestamp // TOTP_PERIOD_SECONDS
    assert compute_totp_at_step(_RFC6238_SHA1_SECRET, step) == expected_code


def test_codes_with_non_ascii_digits_are_rejected_without_an_error() -> None:
    arabic_indic = "".join(chr(0x0660 + int(digit)) for digit in "287082")
    assert verify_totp_code(_RFC6238_SHA1_SECRET, arabic_indic, now_timestamp=59) is None
    assert verify_totp_code(_RFC6238_SHA1_SECRET, "287 082", now_timestamp=59) == 1


async def _make_admin(
    db: AsyncSession,
    *,
    email: str,
    password: str = "StrongStaffPass123!",
    role: AdminRoleSlug = AdminRoleSlug.OPERATIONS_MANAGER,
    full_name: str = "Two Factor Tester",
) -> AdminUser:
    roles = await ensure_default_roles(db)
    admin = AdminUser(
        email=email,
        full_name=full_name,
        password_hash=hash_password(password),
        role_id=roles[role.value].id,
        is_active=True,
    )
    db.add(admin)
    await db.commit()
    await db.refresh(admin)
    return admin


async def _login_password(client: AsyncClient, email: str, password: str = "StrongStaffPass123!"):
    return await client.post(
        "/api/admin/auth/login",
        json={"email": email, "password": password},
    )


async def _current_code(db: AsyncSession, admin_id: uuid.UUID, *, step_offset: int = 0) -> str:
    record = await db.scalar(
        select(AdminTwoFactor).where(AdminTwoFactor.admin_user_id == admin_id)
    )
    assert record is not None
    secret = derive_totp_secret(admin_id, record.nonce)
    step = int(time.time() // TOTP_PERIOD_SECONDS) + step_offset
    return compute_totp_at_step(secret, step)


@pytest.mark.asyncio
async def test_setup_confirm_login_replay_recovery_and_disable(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    admin = await _make_admin(db_session, email="ops2fa@rawescape.in")

    # Open two sessions before enabling 2FA.
    s1 = (await _login_password(client, "ops2fa@rawescape.in")).json()
    s2 = (await _login_password(client, "ops2fa@rawescape.in")).json()
    h2 = {"Authorization": f"Bearer {s2['accessToken']}"}

    # Initial status: disabled.
    st = await client.get("/api/admin/auth/two-factor", headers=h2)
    assert st.status_code == 200
    assert st.json()["enabled"] is False
    assert st.json()["pendingSetup"] is False

    # Setup requires current password.
    bad_setup = await client.post(
        "/api/admin/auth/two-factor/setup",
        headers=h2,
        json={"password": "WrongPassword123!"},
    )
    assert bad_setup.status_code == 401

    setup = await client.post(
        "/api/admin/auth/two-factor/setup",
        headers=h2,
        json={"password": "StrongStaffPass123!"},
    )
    assert setup.status_code == 200
    assert setup.json()["otpauthUri"].startswith("otpauth://totp/")
    assert setup.json()["secret"]
    assert "no-store" in setup.headers["cache-control"]

    # Confirm turns it on, returns 10 recovery codes, and ends the OTHER session.
    code = await _current_code(db_session, admin.id, step_offset=-1)
    confirm = await client.post(
        "/api/admin/auth/two-factor/confirm",
        headers=h2,
        json={"code": code},
    )
    assert confirm.status_code == 200
    recovery_codes = confirm.json()["recoveryCodes"]
    assert len(recovery_codes) == 10

    # First session is revoked, current session stays live.
    assert (
        await client.get(
            "/api/admin/auth/me",
            headers={"Authorization": f"Bearer {s1['accessToken']}"},
        )
    ).status_code == 401
    assert (await client.get("/api/admin/auth/me", headers=h2)).status_code == 200

    # Replaying the exact same step used during confirm must fail.
    last_login_before = (await db_session.get(AdminUser, admin.id)).last_login_at
    challenge_res = await _login_password(client, "ops2fa@rawescape.in")
    assert challenge_res.status_code == 200
    challenge_body = challenge_res.json()
    assert challenge_body["twoFactorRequired"] is True
    assert "accessToken" not in challenge_body
    challenge_token = challenge_body["challengeToken"]

    # Challenge token must NEVER work as access or refresh token.
    assert (
        await client.get(
            "/api/admin/auth/me",
            headers={"Authorization": f"Bearer {challenge_token}"},
        )
    ).status_code == 401
    saved_cookies = dict(client.cookies)
    client.cookies.clear()
    try:
        assert (
            await client.post(
                "/api/admin/auth/refresh",
                json={"refreshToken": challenge_token},
            )
        ).status_code == 401
    finally:
        client.cookies.update(saved_cookies)

    # last_login_at must not have changed yet.
    await db_session.refresh(admin)
    assert admin.last_login_at.replace(tzinfo=None) == last_login_before.replace(tzinfo=None)

    # Wrong code / replayed code share the exact same error message.
    replay_res = await client.post(
        "/api/admin/auth/login/two-factor",
        json={"challengeToken": challenge_token, "code": code},
    )
    assert replay_res.status_code == 401
    wrong_res = await client.post(
        "/api/admin/auth/login/two-factor",
        json={"challengeToken": challenge_token, "code": "000000"},
    )
    assert wrong_res.status_code == 401
    assert replay_res.json()["error"]["message"] == wrong_res.json()["error"]["message"]

    # Current step (+1 relative to -1) succeeds.
    good_code = await _current_code(db_session, admin.id, step_offset=0)
    ok_res = await client.post(
        "/api/admin/auth/login/two-factor",
        json={"challengeToken": challenge_token, "code": good_code},
    )
    assert ok_res.status_code == 200
    assert ok_res.json()["accessToken"]
    assert "raw_escape_refresh" in ok_res.cookies

    # Recovery code works once, then fails on second use.
    ch2 = (await _login_password(client, "ops2fa@rawescape.in")).json()["challengeToken"]
    rec_ok = await client.post(
        "/api/admin/auth/login/two-factor",
        json={"challengeToken": ch2, "code": recovery_codes[0].lower().replace("-", " ")},
    )
    assert rec_ok.status_code == 200

    ch3 = (await _login_password(client, "ops2fa@rawescape.in")).json()["challengeToken"]
    rec_reuse = await client.post(
        "/api/admin/auth/login/two-factor",
        json={"challengeToken": ch3, "code": recovery_codes[0]},
    )
    assert rec_reuse.status_code == 401

    # Status shows 9 recovery codes remaining.
    st2 = await client.get("/api/admin/auth/two-factor", headers=h2)
    assert st2.json()["enabled"] is True
    assert st2.json()["recoveryCodesRemaining"] == 9

    # Regenerate recovery codes requires password + valid TOTP code.
    next_code = await _current_code(db_session, admin.id, step_offset=1)
    regen = await client.post(
        "/api/admin/auth/two-factor/recovery-codes",
        headers=h2,
        json={"password": "StrongStaffPass123!", "code": next_code},
    )
    assert regen.status_code == 200
    new_codes = regen.json()["recoveryCodes"]
    assert len(new_codes) == 10

    # Disable using a recovery code clears two-factor.
    dis = await client.post(
        "/api/admin/auth/two-factor/disable",
        headers=h2,
        json={"password": "StrongStaffPass123!", "code": new_codes[0]},
    )
    assert dis.status_code == 204
    st3 = await client.get("/api/admin/auth/two-factor", headers=h2)
    assert st3.json()["enabled"] is False

    # Audit logs must never contain codes.
    audits = list((await db_session.execute(select(AuditLog))).scalars())
    for a in audits:
        assert code not in str(a.details)
        assert good_code not in str(a.details)
        assert recovery_codes[0] not in str(a.details)


@pytest.mark.asyncio
async def test_access_token_rejected_by_two_factor_login_and_password_change_invalidates_challenge(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    admin = await _make_admin(db_session, email="pwdchange@rawescape.in")
    login_data = (await _login_password(client, "pwdchange@rawescape.in")).json()
    headers = {"Authorization": f"Bearer {login_data['accessToken']}"}

    await client.post(
        "/api/admin/auth/two-factor/setup",
        headers=headers,
        json={"password": "StrongStaffPass123!"},
    )
    code = await _current_code(db_session, admin.id)
    await client.post(
        "/api/admin/auth/two-factor/confirm",
        headers=headers,
        json={"code": code},
    )

    # Normal access token must be rejected as challengeToken.
    wrong_type = await client.post(
        "/api/admin/auth/login/two-factor",
        json={"challengeToken": login_data["accessToken"], "code": code},
    )
    assert wrong_type.status_code == 401

    # Valid challenge becomes invalid after password hash changes.
    ch = create_two_factor_challenge_token(str(admin.id), admin.password_hash)
    admin.password_hash = hash_password("BrandNewPassword999!")
    await db_session.commit()

    next_code = await _current_code(db_session, admin.id, step_offset=1)
    res = await client.post(
        "/api/admin/auth/login/two-factor",
        json={"challengeToken": ch, "code": next_code},
    )
    assert res.status_code == 401
    assert "expired" in res.json()["error"]["message"].lower()


@pytest.mark.asyncio
async def test_two_factor_login_rate_limit(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    admin = await _make_admin(db_session, email="rl2fa@rawescape.in")
    login_data = (await _login_password(client, "rl2fa@rawescape.in")).json()
    headers = {"Authorization": f"Bearer {login_data['accessToken']}"}
    await client.post(
        "/api/admin/auth/two-factor/setup",
        headers=headers,
        json={"password": "StrongStaffPass123!"},
    )
    code = await _current_code(db_session, admin.id)
    await client.post(
        "/api/admin/auth/two-factor/confirm",
        headers=headers,
        json={"code": code},
    )

    ch = (await _login_password(client, "rl2fa@rawescape.in")).json()["challengeToken"]
    for _ in range(5):
        bad = await client.post(
            "/api/admin/auth/login/two-factor",
            json={"challengeToken": ch, "code": "000000"},
        )
        assert bad.status_code == 401

    blocked = await client.post(
        "/api/admin/auth/login/two-factor",
        json={"challengeToken": ch, "code": "000000"},
    )
    assert blocked.status_code == 429


@pytest.mark.asyncio
async def test_super_admin_reset_two_factor_and_team_flag(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    super_admin = await _make_admin(
        db_session,
        email="super2fa@rawescape.in",
        role=AdminRoleSlug.SUPER_ADMIN,
        full_name="Super Admin",
    )
    staff = await _make_admin(
        db_session,
        email="leader2fa@rawescape.in",
        role=AdminRoleSlug.TREK_LEADER,
        full_name="Field Leader",
    )

    # Enroll staff in 2FA.
    staff_login = (await _login_password(client, "leader2fa@rawescape.in")).json()
    staff_headers = {"Authorization": f"Bearer {staff_login['accessToken']}"}
    await client.post(
        "/api/admin/auth/two-factor/setup",
        headers=staff_headers,
        json={"password": "StrongStaffPass123!"},
    )
    code = await _current_code(db_session, staff.id)
    await client.post(
        "/api/admin/auth/two-factor/confirm",
        headers=staff_headers,
        json={"code": code},
    )

    # Super admin cannot reset their own 2FA via the team route.
    super_token, _ = create_access_token(
        subject=str(super_admin.id),
        role=AdminRoleSlug.SUPER_ADMIN.value,
        permissions=["*"],
    )
    super_headers = {"Authorization": f"Bearer {super_token}"}

    self_reset = await client.post(
        f"/api/admin/team/{super_admin.id}/reset-two-factor",
        headers=super_headers,
    )
    assert self_reset.status_code == 409

    # Non-super admin is forbidden.
    forbidden = await client.post(
        f"/api/admin/team/{staff.id}/reset-two-factor",
        headers=staff_headers,
    )
    assert forbidden.status_code == 403

    # Team list reports twoFactorEnabled accurately.
    team = (await client.get("/api/admin/team", headers=super_headers)).json()
    by_email = {row["email"]: row for row in team}
    assert by_email["leader2fa@rawescape.in"]["twoFactorEnabled"] is True
    assert by_email["super2fa@rawescape.in"]["twoFactorEnabled"] is False

    # Reset clears 2FA, ends sessions, audits, and notifies the staff member.
    reset_res = await client.post(
        f"/api/admin/team/{staff.id}/reset-two-factor",
        headers=super_headers,
    )
    assert reset_res.status_code == 200
    assert reset_res.json()["twoFactorEnabled"] is False

    note = await db_session.scalar(
        select(AdminNotification).where(AdminNotification.admin_user_id == staff.id)
    )
    assert note is not None
    assert "two-factor" in note.title.lower()

    audit = await db_session.scalar(
        select(AuditLog).where(
            AuditLog.action == "team.two_factor_reset",
            AuditLog.resource_id == str(staff.id),
        )
    )
    assert audit is not None

    live_sessions = list(
        (
            await db_session.execute(
                select(AdminSession).where(
                    AdminSession.admin_user_id == staff.id,
                    AdminSession.revoked_at.is_(None),
                )
            )
        ).scalars()
    )
    assert live_sessions == []
