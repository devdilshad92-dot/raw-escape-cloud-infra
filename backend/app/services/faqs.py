"""CMS-managed FAQs: public listing and admin CRUD (content managers)."""

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import NotFoundError
from app.models import AdminUser, AuditLog, Faq
from app.schemas.faq import (
    AdminFaqCreateRequest,
    AdminFaqResponse,
    AdminFaqUpdateRequest,
    FaqSchema,
)

_ORDER = (Faq.sort_order.asc(), Faq.created_at.asc())


def _audit(
    db: AsyncSession, admin: AdminUser, action: str, faq_id: uuid.UUID, details: dict
) -> None:
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action=action,
            resource_type="faq",
            resource_id=str(faq_id),
            details=details,
        )
    )


async def list_public_faqs(db: AsyncSession, *, category: str | None = None) -> list[FaqSchema]:
    """Active FAQs in admin-defined order, optionally for one category (case-insensitive)."""
    stmt = select(Faq).where(Faq.is_active.is_(True)).order_by(*_ORDER)
    rows = (await db.execute(stmt)).scalars().all()
    wanted = category.strip().casefold() if category and category.strip() else None
    return [
        FaqSchema(id=str(f.id), question=f.question, answer=f.answer, category=f.category)
        for f in rows
        if wanted is None or f.category.casefold() == wanted
    ]


async def list_admin_faqs(db: AsyncSession) -> list[AdminFaqResponse]:
    rows = (await db.execute(select(Faq).order_by(*_ORDER))).scalars().all()
    return [AdminFaqResponse.model_validate(f) for f in rows]


async def create_admin_faq(
    db: AsyncSession, payload: AdminFaqCreateRequest, *, admin: AdminUser
) -> AdminFaqResponse:
    faq = Faq(**payload.model_dump())
    db.add(faq)
    await db.flush()
    _audit(db, admin, "faq.created", faq.id, {"question": faq.question})
    await db.commit()
    await db.refresh(faq)
    return AdminFaqResponse.model_validate(faq)


async def update_admin_faq(
    db: AsyncSession, faq_id: uuid.UUID, payload: AdminFaqUpdateRequest, *, admin: AdminUser
) -> AdminFaqResponse:
    faq = await db.get(Faq, faq_id)
    if faq is None:
        raise NotFoundError("FAQ was not found.")
    changes = payload.model_dump(exclude_unset=True)
    for field, value in changes.items():
        setattr(faq, field, value)
    _audit(db, admin, "faq.updated", faq.id, {"fields": sorted(changes)})
    await db.commit()
    await db.refresh(faq)
    return AdminFaqResponse.model_validate(faq)


async def delete_admin_faq(db: AsyncSession, faq_id: uuid.UUID, *, admin: AdminUser) -> None:
    faq = await db.get(Faq, faq_id)
    if faq is None:
        raise NotFoundError("FAQ was not found.")
    question = faq.question
    await db.delete(faq)
    _audit(db, admin, "faq.deleted", faq_id, {"question": question})
    await db.commit()
