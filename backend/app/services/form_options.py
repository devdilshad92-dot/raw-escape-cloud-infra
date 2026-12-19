"""Service layer for editable trek-form dropdown option lists."""

import uuid

from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.exc import StaleDataError

from app.core.exceptions import AppError, ConflictError
from app.models import AdminUser, AuditLog, FormOption, FormOptionGroup
from app.schemas.form_option import (
    MAX_FORM_OPTIONS_PER_GROUP,
    FormOptionItemResponse,
    FormOptionReplaceRequest,
    FormOptionsAllResponse,
    option_label_key,
)


def _record_audit(
    db: AsyncSession,
    *,
    admin: AdminUser,
    group: FormOptionGroup,
    details: dict,
) -> None:
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="form_options.updated",
            resource_type="form_option_group",
            resource_id=group.value,
            details=details,
        )
    )


def _to_item(row: FormOption) -> FormOptionItemResponse:
    return FormOptionItemResponse(id=row.id, label=row.label, is_active=row.is_active)


async def list_all_form_options(db: AsyncSession) -> FormOptionsAllResponse:
    groups: dict[str, list[FormOptionItemResponse]] = {g.value: [] for g in FormOptionGroup}
    rows = (
        await db.execute(
            select(FormOption).order_by(
                FormOption.option_group.asc(),
                FormOption.display_order.asc(),
                FormOption.id.asc(),
            )
        )
    ).scalars()
    for row in rows:
        if row.option_group in groups:
            groups[row.option_group].append(_to_item(row))
    return FormOptionsAllResponse(groups=groups)


async def add_form_option(
    db: AsyncSession,
    group: FormOptionGroup,
    label: str,
    *,
    admin: AdminUser,
) -> tuple[FormOptionItemResponse, bool]:
    """Add an option, reactivate an inactive match, or return an active match unchanged.

    Returns `(item, created)`. Concurrent inserts of the same label resolve to the existing row.
    """
    key = option_label_key(label)
    existing = await db.scalar(
        select(FormOption).where(
            FormOption.option_group == group.value,
            FormOption.label_key == key,
        )
    )
    if existing is not None:
        if not existing.is_active:
            existing.is_active = True
            existing.label = label
            _record_audit(
                db,
                admin=admin,
                group=group,
                details={"operation": "reactivated", "option_id": str(existing.id)},
            )
            await db.commit()
            await db.refresh(existing)
        return _to_item(existing), False

    count = int(
        await db.scalar(
            select(func.count(FormOption.id)).where(FormOption.option_group == group.value)
        )
        or 0
    )
    if count >= MAX_FORM_OPTIONS_PER_GROUP:
        raise AppError(
            f"{group.value} may contain at most {MAX_FORM_OPTIONS_PER_GROUP} options.",
            status_code=422,
        )
    max_order = await db.scalar(
        select(func.max(FormOption.display_order)).where(FormOption.option_group == group.value)
    )
    next_order = (int(max_order) + 1) if max_order is not None else 0

    option = FormOption(
        option_group=group.value,
        label=label,
        label_key=key,
        display_order=next_order,
        is_active=True,
    )
    try:
        async with db.begin_nested():
            db.add(option)
            await db.flush()
    except IntegrityError:
        existing_after = await db.scalar(
            select(FormOption).where(
                FormOption.option_group == group.value,
                FormOption.label_key == key,
            )
        )
        if existing_after is None:
            raise
        if not existing_after.is_active:
            existing_after.is_active = True
            existing_after.label = label
            _record_audit(
                db,
                admin=admin,
                group=group,
                details={"operation": "reactivated", "option_id": str(existing_after.id)},
            )
            await db.commit()
            await db.refresh(existing_after)
        return _to_item(existing_after), False

    _record_audit(
        db,
        admin=admin,
        group=group,
        details={"operation": "added", "option_id": str(option.id)},
    )
    await db.commit()
    await db.refresh(option)
    return _to_item(option), True


async def replace_form_options(
    db: AsyncSession,
    group: FormOptionGroup,
    payload: FormOptionReplaceRequest,
    *,
    admin: AdminUser,
) -> list[FormOptionItemResponse]:
    existing_rows = list(
        (
            await db.execute(
                select(FormOption)
                .where(FormOption.option_group == group.value)
                # Locked in a fixed order so two people saving one list cannot deadlock.
                .order_by(FormOption.id.asc())
                .with_for_update()
            )
        ).scalars()
    )
    by_id = {row.id: row for row in existing_rows}

    kept_ids: set[uuid.UUID] = set()
    for item in payload.items:
        if item.id is not None:
            if item.id not in by_id:
                raise AppError("An option id does not belong to this group.", status_code=422)
            kept_ids.add(item.id)

    delete_ids = [row.id for row in existing_rows if row.id not in kept_ids]
    ordered: list[FormOption] = []
    try:
        if delete_ids:
            await db.execute(delete(FormOption).where(FormOption.id.in_(delete_ids)))
            await db.flush()

        # Assign temporary unique keys before final keys so swapping labels never trips the
        # unique constraint on (option_group, label_key).
        for item in payload.items:
            if item.id is not None:
                by_id[item.id].label_key = f"__tmp__{item.id.hex}"
        if kept_ids:
            await db.flush()

        for index, item in enumerate(payload.items):
            key = option_label_key(item.label)
            if item.id is not None:
                row = by_id[item.id]
                row.label = item.label
                row.label_key = key
                row.display_order = index
                row.is_active = item.is_active
                ordered.append(row)
            else:
                row = FormOption(
                    option_group=group.value,
                    label=item.label,
                    label_key=key,
                    display_order=index,
                    is_active=item.is_active,
                )
                db.add(row)
                ordered.append(row)

        await db.flush()
    except (IntegrityError, StaleDataError) as exc:
        await db.rollback()
        raise ConflictError("These choices changed meanwhile. Reload and try again.") from exc
    _record_audit(
        db,
        admin=admin,
        group=group,
        details={
            "operation": "replaced",
            "count": len(ordered),
            "deleted_count": len(delete_ids),
        },
    )
    await db.commit()
    for row in ordered:
        await db.refresh(row)
    return [_to_item(row) for row in ordered]
