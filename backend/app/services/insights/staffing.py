"""Which trek leaders are free for a departure, and why. A person still assigns them."""

import uuid
from collections import defaultdict
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.core.exceptions import NotFoundError
from app.models import AdminRole, AdminRoleSlug, AdminUser, Batch, StaffTimeOff, Trip
from app.schemas.insights import LeaderSuggestion

_NEAR = timedelta(days=15)


async def suggest_leaders(db: AsyncSession, batch_id: uuid.UUID) -> list[LeaderSuggestion]:
    batch = await db.get(Batch, batch_id)
    if batch is None:
        raise NotFoundError("Departure was not found.")
    leaders = list(
        await db.scalars(
            select(AdminUser)
            .join(AdminRole, AdminRole.id == AdminUser.role_id)
            .where(AdminUser.is_active.is_(True), AdminRole.slug == AdminRoleSlug.TREK_LEADER.value)
            .order_by(AdminUser.full_name)
        )
    )
    ids = [leader.id for leader in leaders]
    if not ids:
        return []
    led: dict[uuid.UUID, list[tuple[Batch, str]]] = defaultdict(list)
    for other, title in (
        await db.execute(
            select(Batch, Trip.title)
            .join(Trip, Trip.id == Batch.trip_id)
            .where(
                Batch.coordinator_admin_id.in_(ids),
                Batch.status != "CANCELLED",
                Batch.id != batch.id,
            )
            .order_by(Batch.start_date)
        )
    ).all():
        led[other.coordinator_admin_id].append((other, title))
    away: dict[uuid.UUID, StaffTimeOff] = {}
    for leave in await db.scalars(
        select(StaffTimeOff).where(
            StaffTimeOff.admin_user_id.in_(ids),
            StaffTimeOff.start_date <= batch.end_date,
            StaffTimeOff.end_date >= batch.start_date,
        )
    ):
        away.setdefault(leave.admin_user_id, leave)

    today = today_ist()
    result = []
    for leader in leaders:
        reasons: list[str] = []
        leave = away.get(leader.id)
        if leave is not None:
            reasons.append(f"Time off {leave.start_date:%d %b} to {leave.end_date:%d %b}")
        for other, title in led[leader.id]:
            if other.start_date <= batch.end_date and other.end_date >= batch.start_date:
                reasons.append(f"Already leading {title} · {other.batch_code}")
        available = not reasons
        past = [o for o, _ in led[leader.id] if o.end_date < today]
        same = sum(1 for o in past if o.trip_id == batch.trip_id)
        near = sum(
            1
            for o, _ in led[leader.id]
            if o.start_date <= batch.end_date + _NEAR and o.end_date >= batch.start_date - _NEAR
        )
        if available:
            reasons.append("Free on these dates")
            reasons.append(f"Has led this trek {same} time(s)" if same else "Has not led this trek")
            if near:
                reasons.append(f"{near} other departure(s) within 15 days")
        result.append(
            LeaderSuggestion(
                admin_id=leader.id,
                name=leader.full_name,
                available=available,
                reasons=reasons,
                led_this_trek=same,
                led_total=len(past),
                departures_near=near,
            )
        )
    result.sort(key=lambda s: (not s.available, -s.led_this_trek, s.departures_near, s.name))
    return result
