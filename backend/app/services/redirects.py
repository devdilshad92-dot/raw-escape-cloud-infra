"""Site-internal URL redirects with loop and chain prevention."""

import uuid

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictError, NotFoundError
from app.models import AdminUser, AuditLog, ContentPage, EnquiryLead, Redirect
from app.schemas.cms_depth import (
    AdminRedirectCreateRequest,
    AdminRedirectUpdateRequest,
    PublicRedirectResolveResponse,
    RedirectResponse,
    normalize_site_path,
)


def _audit(
    db: AsyncSession, admin: AdminUser, action: str, redirect_id: uuid.UUID, details: dict
) -> None:
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action=action,
            resource_type="redirect",
            resource_id=str(redirect_id),
            details=details,
        )
    )


async def _ensure_no_chain_or_loop(
    db: AsyncSession,
    *,
    from_path: str,
    to_path: str,
    exclude_id: uuid.UUID | None = None,
) -> None:
    if from_path == to_path:
        raise ConflictError("A redirect cannot point to itself.")

    dup_stmt = select(Redirect.id).where(Redirect.from_path == from_path)
    if exclude_id is not None:
        dup_stmt = dup_stmt.where(Redirect.id != exclude_id)
    if await db.scalar(dup_stmt) is not None:
        raise ConflictError(f"A redirect from '{from_path}' already exists.")

    # Reject chains in either direction (which also rejects all multi-step loops).
    outgoing_stmt = select(Redirect.id).where(Redirect.from_path == to_path)
    if exclude_id is not None:
        outgoing_stmt = outgoing_stmt.where(Redirect.id != exclude_id)
    if await db.scalar(outgoing_stmt) is not None:
        raise ConflictError(
            f"Target '{to_path}' already redirects elsewhere. Point directly to the final path."
        )

    incoming_stmt = select(Redirect.id).where(Redirect.to_path == from_path)
    if exclude_id is not None:
        incoming_stmt = incoming_stmt.where(Redirect.id != exclude_id)
    if await db.scalar(incoming_stmt) is not None:
        raise ConflictError(
            f"Another redirect already points to '{from_path}'. Update that redirect instead."
        )


async def rename_trip_references(db: AsyncSession, *, old_slug: str, new_slug: str) -> None:
    """Leads and page trip cards store the trip's slug, so they follow a rename."""
    await db.execute(
        update(EnquiryLead)
        .where(EnquiryLead.interested_trip_slug == old_slug)
        .values(interested_trip_slug=new_slug)
    )
    for page in (await db.scalars(select(ContentPage))).all():
        blocks = [
            {
                **block,
                "tripSlugs": [new_slug if s == old_slug else s for s in block["tripSlugs"]],
            }
            if block.get("type") == "trip_cards"
            else block
            for block in page.blocks or []
        ]
        if blocks != page.blocks:
            page.blocks = blocks


async def create_slug_redirect(
    db: AsyncSession,
    *,
    old_path: str,
    new_path: str,
    admin_id: uuid.UUID | None,
) -> None:
    """Redirect a renamed page's old address to the new one and collapse chains."""
    if old_path == new_path:
        return

    # Remove any reverse redirect (e.g. changing slug back to an older slug).
    reverse = await db.scalar(
        select(Redirect).where(Redirect.from_path == new_path, Redirect.to_path == old_path)
    )
    if reverse is not None:
        await db.delete(reverse)
    else:
        any_from_new = await db.scalar(select(Redirect).where(Redirect.from_path == new_path))
        if any_from_new is not None:
            await db.delete(any_from_new)

    # Collapse existing redirects pointing at old_path so they point directly to new_path.
    pointing_here = (
        await db.execute(select(Redirect).where(Redirect.to_path == old_path))
    ).scalars().all()
    for item in pointing_here:
        if item.from_path == new_path:
            await db.delete(item)
        else:
            item.to_path = new_path

    existing_old = await db.scalar(select(Redirect).where(Redirect.from_path == old_path))
    if existing_old is not None:
        existing_old.to_path = new_path
        existing_old.permanent = True
    else:
        db.add(
            Redirect(
                from_path=old_path,
                to_path=new_path,
                permanent=True,
                created_by=admin_id,
            )
        )


async def list_admin_redirects(db: AsyncSession) -> list[RedirectResponse]:
    rows = (await db.execute(select(Redirect).order_by(Redirect.from_path.asc()))).scalars().all()
    return [RedirectResponse.model_validate(r) for r in rows]


async def create_admin_redirect(
    db: AsyncSession,
    payload: AdminRedirectCreateRequest,
    *,
    admin: AdminUser,
) -> RedirectResponse:
    await _ensure_no_chain_or_loop(db, from_path=payload.from_path, to_path=payload.to_path)
    redirect = Redirect(
        from_path=payload.from_path,
        to_path=payload.to_path,
        permanent=payload.permanent,
        created_by=admin.id,
    )
    db.add(redirect)
    await db.flush()
    _audit(
        db,
        admin,
        "redirect.created",
        redirect.id,
        {"from_path": redirect.from_path, "to_path": redirect.to_path},
    )
    await db.commit()
    await db.refresh(redirect)
    return RedirectResponse.model_validate(redirect)


async def update_admin_redirect(
    db: AsyncSession,
    redirect_id: uuid.UUID,
    payload: AdminRedirectUpdateRequest,
    *,
    admin: AdminUser,
) -> RedirectResponse:
    redirect = await db.get(Redirect, redirect_id)
    if redirect is None:
        raise NotFoundError("Redirect was not found.")

    changes = payload.model_dump(exclude_unset=True)
    new_from = changes.get("from_path", redirect.from_path)
    new_to = changes.get("to_path", redirect.to_path)
    await _ensure_no_chain_or_loop(
        db, from_path=new_from, to_path=new_to, exclude_id=redirect.id
    )

    for field, value in changes.items():
        setattr(redirect, field, value)

    _audit(
        db,
        admin,
        "redirect.updated",
        redirect.id,
        {"from_path": redirect.from_path, "to_path": redirect.to_path},
    )
    await db.commit()
    await db.refresh(redirect)
    return RedirectResponse.model_validate(redirect)


async def delete_admin_redirect(
    db: AsyncSession,
    redirect_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> None:
    redirect = await db.get(Redirect, redirect_id)
    if redirect is None:
        raise NotFoundError("Redirect was not found.")
    from_path = redirect.from_path
    await db.delete(redirect)
    _audit(db, admin, "redirect.deleted", redirect_id, {"from_path": from_path})
    await db.commit()


async def resolve_public_redirect(
    db: AsyncSession, path: str
) -> PublicRedirectResolveResponse:
    try:
        normalized = normalize_site_path(path, field_label="path")
    except ValueError as exc:
        raise NotFoundError("Redirect was not found.") from exc
    redirect = await db.scalar(select(Redirect).where(Redirect.from_path == normalized))
    if redirect is None:
        raise NotFoundError("Redirect was not found.")
    return PublicRedirectResolveResponse(
        from_path=redirect.from_path,
        to_path=redirect.to_path,
        permanent=redirect.permanent,
    )
