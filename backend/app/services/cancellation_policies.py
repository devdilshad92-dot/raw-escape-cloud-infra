"""Cancellation policy versions. With none published, the policy is switched off."""

import uuid
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.models import (
    AdminUser,
    AuditLog,
    CancellationPolicy,
    CancellationPolicyStatus,
    Trip,
)
from app.models.trip import publicly_listed
from app.schemas.cancellation import (
    CancellationPolicyPublishRequest,
    CancellationPolicyResponse,
    CancellationPolicyWriteRequest,
    RefundRulesSchema,
)

_DRAFT = CancellationPolicyStatus.DRAFT.value
_PUBLISHED = CancellationPolicyStatus.PUBLISHED.value


def _in_force(
    policies: list[CancellationPolicy], trip_id: uuid.UUID | None, on: date
) -> CancellationPolicy | None:
    """Newest started version for the trip itself, else the newest for every trip."""
    started = [
        p
        for p in policies
        if p.status == _PUBLISHED and p.effective_from is not None and p.effective_from <= on
    ]
    for scope in (trip_id, None):
        matching = [p for p in started if p.trip_id == scope]
        if matching:
            return max(matching, key=lambda p: (p.effective_from, p.published_at, str(p.id)))
    return None


async def policy_snapshot_for(db: AsyncSession, trip_id: uuid.UUID) -> dict[str, Any] | None:
    """The rules a booking made now must keep, whatever is published later."""
    rows = await db.execute(
        select(CancellationPolicy).where(
            CancellationPolicy.status == _PUBLISHED,
            or_(CancellationPolicy.trip_id == trip_id, CancellationPolicy.trip_id.is_(None)),
        )
    )
    policy = _in_force(list(rows.scalars()), trip_id, today_ist())
    if policy is None:
        return None
    assert policy.effective_from is not None
    return {
        "policy_id": str(policy.id),
        "name": policy.name,
        "effective_from": policy.effective_from.isoformat(),
        "rules": policy.rules,
    }


async def public_refund_rules(db: AsyncSession, slug: str) -> RefundRulesSchema | None:
    trip_id = await db.scalar(select(Trip.id).where(Trip.slug == slug, publicly_listed()))
    if trip_id is None:
        raise NotFoundError(f"Trip '{slug}' was not found.")
    snapshot = await policy_snapshot_for(db, trip_id)
    return RefundRulesSchema.model_validate(snapshot) if snapshot else None


def _to_response(policy: CancellationPolicy, *, in_force: bool) -> CancellationPolicyResponse:
    response = CancellationPolicyResponse.model_validate(policy)
    response.in_force = in_force
    return response


async def list_policies(db: AsyncSession) -> list[CancellationPolicyResponse]:
    policies = list(
        (
            await db.execute(
                select(CancellationPolicy).order_by(CancellationPolicy.created_at.desc())
            )
        ).scalars()
    )
    today = today_ist()
    return [
        _to_response(p, in_force=_in_force(policies, p.trip_id, today) is p) for p in policies
    ]


async def _lock_policy(db: AsyncSession, policy_id: uuid.UUID) -> CancellationPolicy:
    policy = await db.scalar(
        select(CancellationPolicy)
        .where(CancellationPolicy.id == policy_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if policy is None:
        raise NotFoundError("Cancellation policy was not found.")
    return policy


async def _finish(
    db: AsyncSession, policy: CancellationPolicy, admin: AdminUser, action: str
) -> CancellationPolicyResponse:
    policy_id = policy.id
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action=f"cancellation_policy.{action}",
            resource_type="cancellation_policy",
            resource_id=str(policy_id),
            details={
                "name": policy.name,
                "trip_id": str(policy.trip_id) if policy.trip_id else None,
                "rules": policy.rules,
                "effective_from": (
                    policy.effective_from.isoformat() if policy.effective_from else None
                ),
            },
        )
    )
    await db.commit()
    return next(p for p in await list_policies(db) if p.id == policy_id)


async def save_draft(
    db: AsyncSession,
    payload: CancellationPolicyWriteRequest,
    *,
    admin: AdminUser,
    policy_id: uuid.UUID | None = None,
) -> CancellationPolicyResponse:
    if payload.trip_id is not None and await db.get(Trip, payload.trip_id) is None:
        raise NotFoundError("Trip was not found.")
    if policy_id is None:
        policy = CancellationPolicy(id=uuid.uuid4(), status=_DRAFT)
        db.add(policy)
    else:
        policy = await _lock_policy(db, policy_id)
        if policy.status != _DRAFT:
            raise ConflictError("Published policies cannot be edited. Create a new draft.")
    policy.name = payload.name
    policy.trip_id = payload.trip_id
    policy.rules = payload.rules.model_dump()
    return await _finish(db, policy, admin, "draft_saved")


async def publish_policy(
    db: AsyncSession,
    policy_id: uuid.UUID,
    payload: CancellationPolicyPublishRequest,
    *,
    admin: AdminUser,
) -> CancellationPolicyResponse:
    """Switch a draft on for bookings made from `effective_from`; older bookings keep theirs."""
    policy = await _lock_policy(db, policy_id)
    if policy.status != _DRAFT:
        raise ConflictError("Only a draft can be published.")
    if payload.effective_from < today_ist():
        raise AppError("The start date cannot be in the past.", status_code=422)
    policy.status = _PUBLISHED
    policy.effective_from = payload.effective_from
    policy.published_at = datetime.now(UTC)
    policy.published_by_admin_id = admin.id
    return await _finish(db, policy, admin, "published")


async def retire_policy(
    db: AsyncSession, policy_id: uuid.UUID, *, admin: AdminUser
) -> CancellationPolicyResponse:
    """Stop using a version for new bookings. Bookings already made under it keep it."""
    policy = await _lock_policy(db, policy_id)
    if policy.status != _PUBLISHED:
        raise ConflictError("Only a published policy can be retired.")
    policy.status = CancellationPolicyStatus.RETIRED.value
    return await _finish(db, policy, admin, "retired")


async def delete_draft(db: AsyncSession, policy_id: uuid.UUID, *, admin: AdminUser) -> None:
    policy = await _lock_policy(db, policy_id)
    if policy.status != _DRAFT:
        raise ConflictError("Only a draft can be deleted.")
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="cancellation_policy.draft_deleted",
            resource_type="cancellation_policy",
            resource_id=str(policy.id),
            details={"name": policy.name, "rules": policy.rules},
        )
    )
    await db.delete(policy)
    await db.commit()
