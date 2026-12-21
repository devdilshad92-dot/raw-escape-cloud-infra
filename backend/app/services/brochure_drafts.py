"""Saved brochure studio drafts: one trip's work in progress, for staff only.

Unlike a style preset a draft keeps the customer's name, price and dates. It is never a quotation:
nothing is sent or frozen from here.
"""

import uuid

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictError, NotFoundError
from app.models import AdminUser, AuditLog, BrochureDraft, Trip
from app.schemas.brochure import (
    BrochureDraftResponse,
    BrochureDraftSaveRequest,
    BrochureDraftUpdateRequest,
)

MAX_DRAFTS_PER_TRIP = 30


def _audit(db: AsyncSession, admin: AdminUser, action: str, draft: BrochureDraft) -> None:
    # The name may hold a customer's name, so the log keeps ids only.
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action=action,
            resource_type="brochure_draft",
            resource_id=str(draft.id),
            details={"trip_id": str(draft.trip_id)},
        )
    )


def _response(draft: BrochureDraft, updated_by_name: str | None) -> BrochureDraftResponse:
    return BrochureDraftResponse.model_validate(
        {
            "id": draft.id,
            "name": draft.name,
            "config": draft.config,
            "version": draft.version,
            "history": draft.history,
            "updated_by_name": updated_by_name,
            "updated_at": draft.updated_at,
        }
    )


async def _commit(db: AsyncSession) -> None:
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise ConflictError("This trip already has a draft with that name.") from exc


async def _get(
    db: AsyncSession, trip_id: uuid.UUID, draft_id: uuid.UUID, *, lock: bool = False
) -> BrochureDraft:
    query = select(BrochureDraft).where(
        BrochureDraft.id == draft_id, BrochureDraft.trip_id == trip_id
    )
    draft = await db.scalar(query.with_for_update() if lock else query)
    if draft is None:
        raise NotFoundError("Brochure draft was not found.")
    return draft


async def list_drafts(db: AsyncSession, trip_id: uuid.UUID) -> list[BrochureDraftResponse]:
    if await db.get(Trip, trip_id) is None:
        raise NotFoundError("Trip was not found.")
    rows = await db.execute(
        select(BrochureDraft, AdminUser.full_name)
        .outerjoin(AdminUser, AdminUser.id == BrochureDraft.updated_by)
        .where(BrochureDraft.trip_id == trip_id)
        .order_by(BrochureDraft.updated_at.desc(), BrochureDraft.name)
    )
    return [_response(draft, name) for draft, name in rows]


async def create_draft(
    db: AsyncSession, trip_id: uuid.UUID, payload: BrochureDraftSaveRequest, *, admin: AdminUser
) -> BrochureDraftResponse:
    if await db.get(Trip, trip_id) is None:
        raise NotFoundError("Trip was not found.")
    count = await db.scalar(
        select(func.count()).select_from(BrochureDraft).where(BrochureDraft.trip_id == trip_id)
    )
    if (count or 0) >= MAX_DRAFTS_PER_TRIP:
        raise ConflictError(
            f"A trip can keep {MAX_DRAFTS_PER_TRIP} drafts. Delete one you no longer need."
        )
    draft = BrochureDraft(
        id=uuid.uuid4(),
        trip_id=trip_id,
        name=payload.name,
        config=payload.config.model_dump(mode="json", by_alias=True, exclude_none=True),
        updated_by=admin.id,
    )
    db.add(draft)
    _audit(db, admin, "brochure_draft.created", draft)
    await _commit(db)
    await db.refresh(draft)
    return _response(draft, admin.full_name)


async def update_draft(
    db: AsyncSession,
    trip_id: uuid.UUID,
    draft_id: uuid.UUID,
    payload: BrochureDraftUpdateRequest,
    *,
    admin: AdminUser,
) -> BrochureDraftResponse:
    draft = await _get(db, trip_id, draft_id, lock=True)
    if draft.version != payload.version:
        raise ConflictError("Someone else saved this draft after you opened it.")
    previous = {
        "version": draft.version,
        "savedAt": draft.updated_at.isoformat(),
        "config": draft.config,
    }
    draft.history = [previous, *draft.history[:4]]
    draft.name = payload.name
    draft.config = payload.config.model_dump(mode="json", by_alias=True, exclude_none=True)
    draft.version += 1
    draft.updated_by = admin.id
    _audit(db, admin, "brochure_draft.updated", draft)
    await _commit(db)
    await db.refresh(draft)
    return _response(draft, admin.full_name)


async def delete_draft(
    db: AsyncSession, trip_id: uuid.UUID, draft_id: uuid.UUID, *, admin: AdminUser
) -> None:
    draft = await _get(db, trip_id, draft_id)
    _audit(db, admin, "brochure_draft.deleted", draft)
    await db.delete(draft)
    await db.commit()
