"""Out-of-pocket staff expense reimbursements."""

import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.models import (
    AdminRole,
    AdminRoleSlug,
    AdminUser,
    AuditLog,
    Batch,
    FinanceApprovalStatus,
    FinanceEntry,
    FinanceEntryKind,
    Trip,
)
from app.schemas.reimbursements import (
    ReimbursementEntryResponse,
    ReimbursementPayRequest,
    ReimbursementPayResponse,
    ReimbursementPersonTotal,
    ReimbursementsListResponse,
    ReimbursementStaffOption,
    ReimbursementStateFilter,
)
from app.services.notifications import notify
from app.services.public_catalog import format_paise

_REIMBURSABLE_KINDS = (FinanceEntryKind.EXPENSE.value, FinanceEntryKind.OVERHEAD.value)


def is_reimbursement_manager(admin: AdminUser) -> bool:
    return admin.role.slug in {
        AdminRoleSlug.SUPER_ADMIN.value,
        AdminRoleSlug.FINANCE_MANAGER.value,
    }


async def list_reimbursement_staff(
    db: AsyncSession, *, admin: AdminUser
) -> list[ReimbursementStaffOption]:
    if not is_reimbursement_manager(admin):
        return [
            ReimbursementStaffOption(
                id=admin.id,
                full_name=admin.full_name,
                role=admin.role.slug,
            )
        ]
    rows = (
        await db.execute(
            select(AdminUser.id, AdminUser.full_name, AdminRole.slug)
            .join(AdminRole, AdminUser.role_id == AdminRole.id)
            .where(AdminUser.is_active.is_(True))
            .order_by(AdminUser.full_name.asc())
        )
    ).all()
    return [
        ReimbursementStaffOption(id=uid, full_name=name, role=str(slug))
        for uid, name, slug in rows
    ]


async def list_reimbursements(
    db: AsyncSession,
    *,
    admin: AdminUser,
    state: ReimbursementStateFilter = "open",
) -> ReimbursementsListResponse:
    can_manage_all = is_reimbursement_manager(admin)
    stmt = (
        select(FinanceEntry, Batch.batch_code, Trip.title)
        .outerjoin(Batch, Batch.id == FinanceEntry.batch_id)
        .outerjoin(Trip, Trip.id == Batch.trip_id)
        .where(
            FinanceEntry.kind.in_(_REIMBURSABLE_KINDS),
            FinanceEntry.paid_by_admin_id.is_not(None),
            FinanceEntry.approval_status != FinanceApprovalStatus.REJECTED.value,
        )
    )
    if not can_manage_all:
        stmt = stmt.where(FinanceEntry.paid_by_admin_id == admin.id)
    stmt = stmt.order_by(FinanceEntry.entry_date.desc(), FinanceEntry.created_at.desc())

    all_rows = list((await db.execute(stmt)).all())
    admin_ids: set[uuid.UUID] = set()
    for entry, _, _ in all_rows:
        if entry.paid_by_admin_id is not None:
            admin_ids.add(entry.paid_by_admin_id)
        if entry.reimbursed_by_admin_id is not None:
            admin_ids.add(entry.reimbursed_by_admin_id)

    names: dict[uuid.UUID, str] = {}
    if admin_ids:
        name_rows = (
            await db.execute(
                select(AdminUser.id, AdminUser.full_name).where(AdminUser.id.in_(admin_ids))
            )
        ).all()
        names = {uid: name for uid, name in name_rows}

    totals_map: dict[uuid.UUID, ReimbursementPersonTotal] = {}
    items: list[ReimbursementEntryResponse] = []
    for entry, batch_code, trip_title in all_rows:
        owner_id = entry.paid_by_admin_id
        if owner_id is None:
            continue
        bucket = totals_map.get(owner_id)
        if bucket is None:
            bucket = ReimbursementPersonTotal(
                admin_user_id=owner_id,
                full_name=names.get(owner_id, "Unknown staff"),
            )
            totals_map[owner_id] = bucket

        if entry.reimbursed_at is not None:
            bucket.paid_count += 1
            bucket.paid_paise += entry.amount_paise
        elif entry.approval_status == FinanceApprovalStatus.APPROVED.value:
            bucket.open_count += 1
            bucket.open_paise += entry.amount_paise
        elif entry.approval_status == FinanceApprovalStatus.PENDING.value:
            bucket.pending_count += 1
            bucket.pending_paise += entry.amount_paise

        if state == "open" and entry.reimbursed_at is not None:
            continue
        if state == "paid" and entry.reimbursed_at is None:
            continue

        items.append(
            ReimbursementEntryResponse(
                id=entry.id,
                kind=entry.kind,
                category=entry.category,
                batch_id=entry.batch_id,
                batch_code=batch_code,
                trip_title=trip_title,
                amount_paise=entry.amount_paise,
                entry_date=entry.entry_date,
                note=entry.note,
                has_receipt=bool(entry.receipt_object_key),
                approval_status=entry.approval_status,
                paid_by_admin_id=owner_id,
                paid_by_name=names.get(owner_id),
                reimbursed_at=entry.reimbursed_at,
                reimbursed_by_admin_id=entry.reimbursed_by_admin_id,
                reimbursed_by_name=(
                    names.get(entry.reimbursed_by_admin_id)
                    if entry.reimbursed_by_admin_id
                    else None
                ),
                reimbursement_method=entry.reimbursement_method,
                reimbursement_reference=entry.reimbursement_reference,
                created_at=entry.created_at,
            )
        )

    totals = sorted(
        totals_map.values(),
        key=lambda row: (-row.open_paise, -row.pending_paise, row.full_name.lower()),
    )
    return ReimbursementsListResponse(
        state=state,
        can_manage_all=can_manage_all,
        totals_by_person=totals,
        items=items,
    )


async def pay_reimbursements(
    db: AsyncSession,
    payload: ReimbursementPayRequest,
    *,
    admin: AdminUser,
) -> ReimbursementPayResponse:
    sorted_ids = sorted(payload.entry_ids)
    rows = (
        await db.execute(
            select(FinanceEntry)
            .where(FinanceEntry.id.in_(sorted_ids))
            .order_by(FinanceEntry.id.asc())
            .with_for_update()
        )
    ).scalars().all()
    if len(rows) != len(sorted_ids):
        raise NotFoundError("One or more finance entries were not found.")

    owners: set[uuid.UUID] = set()
    for entry in rows:
        if entry.kind not in _REIMBURSABLE_KINDS or entry.paid_by_admin_id is None:
            raise AppError(
                "Only out-of-pocket expenses or overheads can be reimbursed.",
                status_code=422,
            )
        if entry.reimbursed_at is not None:
            raise ConflictError("One or more selected entries were already reimbursed.")
        if entry.approval_status != FinanceApprovalStatus.APPROVED.value:
            raise ConflictError("Only approved entries can be marked as reimbursed.")
        owners.add(entry.paid_by_admin_id)

    if len(owners) != 1:
        raise AppError(
            "Select entries for one staff member at a time.",
            status_code=422,
        )

    owner_id = next(iter(owners))
    if owner_id == admin.id and admin.role.slug != AdminRoleSlug.SUPER_ADMIN.value:
        raise ConflictError("You cannot mark your own reimbursement as paid.")

    now = datetime.now(UTC)
    total_paise = 0
    for entry in rows:
        entry.reimbursed_at = now
        entry.reimbursed_by_admin_id = admin.id
        entry.reimbursement_method = payload.method
        entry.reimbursement_reference = payload.reference
        entry.updated_by_admin_id = admin.id
        total_paise += entry.amount_paise

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="reimbursement.paid",
            resource_type="finance_entry",
            resource_id=str(rows[0].id) if len(rows) == 1 else None,
            details={
                "paid_by_admin_id": str(owner_id),
                "entry_ids": [str(e.id) for e in rows],
                "count": len(rows),
                "total_paise": total_paise,
                "method": payload.method,
                "reference": payload.reference,
            },
        )
    )
    noun = "expense" if len(rows) == 1 else "expenses"
    notify(
        db,
        owner_id,
        kind="reimbursement.paid",
        title=(
            f"Reimbursement paid: {format_paise(total_paise)} "
            f"for {len(rows)} {noun} ({payload.method.replace('_', ' ').title()})"
        ),
        tab="availability",
        actor_admin_id=admin.id,
    )
    await db.commit()
    return ReimbursementPayResponse(
        paid_count=len(rows),
        total_paise=total_paise,
        paid_by_admin_id=owner_id,
        method=payload.method,
        reimbursed_at=now,
        entry_ids=[e.id for e in rows],
    )
