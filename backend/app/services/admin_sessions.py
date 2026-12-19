"""Stored staff sign-in sessions, so a sign-in can be ended before its tokens expire."""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models import AdminSession


def _as_utc(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


async def open_session(
    db: AsyncSession, admin_id: uuid.UUID, *, user_agent: str | None
) -> AdminSession:
    """Record a sign-in and clear this person's expired rows. The caller commits."""
    now = datetime.now(UTC)
    await db.execute(
        delete(AdminSession)
        .where(AdminSession.admin_user_id == admin_id, AdminSession.expires_at <= now)
        .execution_options(synchronize_session=False)
    )
    session = AdminSession(
        id=uuid.uuid4(),
        admin_user_id=admin_id,
        created_at=now,
        last_used_at=now,
        expires_at=now + timedelta(days=get_settings().refresh_token_expire_days),
        user_agent=(user_agent or "").strip()[:255] or None,
    )
    db.add(session)
    return session


async def get_live_session(
    db: AsyncSession, session_id: object, admin_id: uuid.UUID
) -> AdminSession | None:
    """Return the session named by a token, or None when it was revoked, expired or not theirs."""
    try:
        parsed = uuid.UUID(str(session_id))
    except ValueError:
        return None
    session = await db.scalar(
        select(AdminSession)
        .where(AdminSession.id == parsed, AdminSession.admin_user_id == admin_id)
        .execution_options(populate_existing=True)
    )
    if (
        session is None
        or session.revoked_at is not None
        or _as_utc(session.expires_at) <= datetime.now(UTC)
    ):
        return None
    return session


async def revoke_sessions(
    db: AsyncSession, admin_id: uuid.UUID, *, only: uuid.UUID | None = None
) -> None:
    """End every open session of a staff member, or just one. The caller commits."""
    stmt = update(AdminSession).where(
        AdminSession.admin_user_id == admin_id, AdminSession.revoked_at.is_(None)
    )
    if only is not None:
        stmt = stmt.where(AdminSession.id == only)
    await db.execute(
        stmt.values(revoked_at=datetime.now(UTC)).execution_options(synchronize_session=False)
    )


def describe_device(user_agent: str | None) -> str:
    """Return a short browser/OS label without exposing the raw user-agent string."""
    if not user_agent:
        return "Unknown device"
    ua = user_agent.lower()

    if "edg/" in ua or "edge/" in ua:
        browser = "Edge"
    elif "opr/" in ua or "opera" in ua:
        browser = "Opera"
    elif "firefox/" in ua or "fxios/" in ua:
        browser = "Firefox"
    elif "samsungbrowser/" in ua:
        browser = "Samsung Internet"
    elif "chrome/" in ua or "crios/" in ua:
        browser = "Chrome"
    elif "safari/" in ua:
        browser = "Safari"
    else:
        browser = None

    if "iphone" in ua:
        platform = "iPhone"
    elif "ipad" in ua:
        platform = "iPad"
    elif "android" in ua:
        platform = "Android"
    elif "mac os x" in ua or "macintosh" in ua:
        platform = "macOS"
    elif "windows" in ua:
        platform = "Windows"
    elif "cros" in ua:
        platform = "ChromeOS"
    elif "linux" in ua:
        platform = "Linux"
    else:
        platform = None

    if browser and platform:
        return f"{browser} on {platform}"
    if browser:
        return browser
    if platform:
        return f"Browser on {platform}"
    return "Unknown device"


async def list_live_sessions(
    db: AsyncSession, admin_id: uuid.UUID
) -> list[AdminSession]:
    """Return active, unexpired sessions for one staff member, newest last-used first."""
    now = datetime.now(UTC)
    result = await db.execute(
        select(AdminSession)
        .where(
            AdminSession.admin_user_id == admin_id,
            AdminSession.revoked_at.is_(None),
            AdminSession.expires_at > now,
        )
        .order_by(AdminSession.last_used_at.desc(), AdminSession.created_at.desc())
    )
    return list(result.scalars().all())


async def revoke_own_session(
    db: AsyncSession, admin_id: uuid.UUID, session_id: uuid.UUID
) -> bool:
    """Revoke one live session belonging to the admin; returns False if missing/inactive/foreign."""
    now = datetime.now(UTC)
    session = await db.scalar(
        select(AdminSession)
        .where(
            AdminSession.id == session_id,
            AdminSession.admin_user_id == admin_id,
            AdminSession.revoked_at.is_(None),
            AdminSession.expires_at > now,
        )
        .with_for_update()
    )
    if session is None:
        return False
    session.revoked_at = now
    await db.flush()
    return True


async def revoke_other_sessions(
    db: AsyncSession, admin_id: uuid.UUID, *, keep_session_id: uuid.UUID
) -> int:
    """Revoke every other live session of this admin. Returns how many were ended."""
    now = datetime.now(UTC)
    result = await db.execute(
        update(AdminSession)
        .where(
            AdminSession.admin_user_id == admin_id,
            AdminSession.revoked_at.is_(None),
            AdminSession.expires_at > now,
            AdminSession.id != keep_session_id,
        )
        .values(revoked_at=now)
        .execution_options(synchronize_session=False)
    )
    return int(result.rowcount or 0)
