"""Block-based CMS landing pages and blog articles (admin CRUD + public reads)."""

import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictError, NotFoundError
from app.models import (
    AdminUser,
    AuditLog,
    ContentPage,
    ContentPageKind,
    ContentPageStatus,
)
from app.schemas.cms_depth import (
    AdminContentPageCreateRequest,
    AdminContentPageResponse,
    AdminContentPageUpdateRequest,
    PublicContentPageDetail,
    PublicContentPageSummary,
)
from app.services.redirects import create_slug_redirect


def _audit(
    db: AsyncSession, admin: AdminUser, action: str, page_id: uuid.UUID, details: dict
) -> None:
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action=action,
            resource_type="content_page",
            resource_id=str(page_id),
            details=details,
        )
    )


def page_path_prefix(kind: str) -> str:
    """Public address of a page: articles live in the journal, landing pages under /p."""
    return "/journal" if kind == ContentPageKind.ARTICLE.value else "/p"


def _public_page_clause(now: datetime | None = None):  # noqa: ANN202
    current = now or datetime.now(UTC)
    return (ContentPage.status == ContentPageStatus.PUBLISHED.value) & (
        ContentPage.publish_at.is_(None) | (ContentPage.publish_at <= current)
    )


async def list_admin_pages(
    db: AsyncSession,
    *,
    kind: str | None = None,
    status: str | None = None,
) -> list[AdminContentPageResponse]:
    stmt = select(ContentPage).order_by(ContentPage.updated_at.desc(), ContentPage.slug.asc())
    if kind:
        stmt = stmt.where(ContentPage.kind == kind.upper())
    if status:
        stmt = stmt.where(ContentPage.status == status.upper())
    rows = (await db.execute(stmt)).scalars().all()
    return [AdminContentPageResponse.model_validate(r) for r in rows]


async def get_admin_page(db: AsyncSession, page_id: uuid.UUID) -> AdminContentPageResponse:
    page = await db.get(ContentPage, page_id)
    if page is None:
        raise NotFoundError("Content page was not found.")
    return AdminContentPageResponse.model_validate(page)


async def create_admin_page(
    db: AsyncSession,
    payload: AdminContentPageCreateRequest,
    *,
    admin: AdminUser,
) -> AdminContentPageResponse:
    existing = await db.scalar(
        select(ContentPage.id).where(
            ContentPage.kind == payload.kind,
            ContentPage.slug == payload.slug,
        )
    )
    if existing is not None:
        raise ConflictError(f"A {payload.kind.lower()} page with slug '{payload.slug}' exists.")

    data = payload.model_dump(exclude={"blocks"})
    data["blocks"] = [b.model_dump(mode="json", by_alias=True) for b in payload.blocks]
    page = ContentPage(**data, author_admin_id=admin.id)
    db.add(page)
    await db.flush()
    _audit(db, admin, "content_page.created", page.id, {"kind": page.kind, "slug": page.slug})
    await db.commit()
    await db.refresh(page)
    return AdminContentPageResponse.model_validate(page)


async def update_admin_page(
    db: AsyncSession,
    page_id: uuid.UUID,
    payload: AdminContentPageUpdateRequest,
    *,
    admin: AdminUser,
) -> AdminContentPageResponse:
    page = await db.get(ContentPage, page_id)
    if page is None:
        raise NotFoundError("Content page was not found.")

    changes = payload.model_dump(exclude_unset=True, exclude={"blocks"})
    if "blocks" in payload.model_fields_set and payload.blocks is not None:
        changes["blocks"] = [b.model_dump(mode="json", by_alias=True) for b in payload.blocks]
    if "slug" in changes and changes["slug"] != page.slug:
        conflict = await db.scalar(
            select(ContentPage.id).where(
                ContentPage.kind == page.kind,
                ContentPage.slug == changes["slug"],
                ContentPage.id != page.id,
            )
        )
        if conflict is not None:
            raise ConflictError(
                f"A {page.kind.lower()} page with slug '{changes['slug']}' already exists."
            )

    if changes.get("slug", page.slug) != page.slug and page.status == "PUBLISHED":
        prefix = page_path_prefix(page.kind)
        await create_slug_redirect(
            db,
            old_path=f"{prefix}/{page.slug}",
            new_path=f"{prefix}/{changes['slug']}",
            admin_id=admin.id,
        )
    for field, value in changes.items():
        setattr(page, field, value)

    _audit(
        db,
        admin,
        "content_page.updated",
        page.id,
        {"kind": page.kind, "slug": page.slug, "fields": sorted(changes.keys())},
    )
    await db.commit()
    await db.refresh(page)
    return AdminContentPageResponse.model_validate(page)


async def delete_admin_page(
    db: AsyncSession,
    page_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> None:
    page = await db.get(ContentPage, page_id)
    if page is None:
        raise NotFoundError("Content page was not found.")
    slug = page.slug
    kind = page.kind
    await db.delete(page)
    _audit(db, admin, "content_page.deleted", page_id, {"kind": kind, "slug": slug})
    await db.commit()


async def list_public_articles(db: AsyncSession) -> list[PublicContentPageSummary]:
    stmt = (
        select(ContentPage)
        .where(
            ContentPage.kind == ContentPageKind.ARTICLE.value,
            _public_page_clause(),
        )
        .order_by(ContentPage.publish_at.desc().nulls_last(), ContentPage.created_at.desc())
    )
    rows = (await db.execute(stmt)).scalars().all()
    return [PublicContentPageSummary.model_validate(r) for r in rows]


async def get_public_page(
    db: AsyncSession, kind: str, slug: str
) -> PublicContentPageDetail:
    normalized_kind = kind.strip().upper()
    if normalized_kind not in {ContentPageKind.LANDING.value, ContentPageKind.ARTICLE.value}:
        raise NotFoundError("Page was not found.")
    page = await db.scalar(
        select(ContentPage).where(
            ContentPage.kind == normalized_kind,
            ContentPage.slug == slug.strip().lower(),
            _public_page_clause(),
        )
    )
    if page is None:
        raise NotFoundError("Page was not found.")
    return PublicContentPageDetail.model_validate(page)
