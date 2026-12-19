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
