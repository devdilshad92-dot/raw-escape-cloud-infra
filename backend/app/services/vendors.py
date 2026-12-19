"""Vendor master, vendor bills, append-only idempotent payments, and statements.

Creating a vendor bill with a batch creates one linked APPROVED EXPENSE in finance_entries
in the same transaction so batch profit counts the cost once. Recording a payment against
a bill NEVER creates another expense entry. `payment_details` is never written to AuditLog.
"""

import io
import uuid
from collections import defaultdict
from datetime import UTC, date, datetime
from decimal import Decimal

import openpyxl
from openpyxl.styles import Font, PatternFill
from sqlalchemy import case, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.models import (
    VENDOR_BILL_TO_EXPENSE_CATEGORY,
    AdminUser,
    AuditLog,
    Batch,
    FinanceApprovalStatus,
    FinanceEntry,
    FinanceEntryKind,
    Vendor,
    VendorBill,
    VendorPayment,
)
from app.schemas.vendors import (
    VendorBillCreateRequest,
    VendorBillResponse,
    VendorBillUpdateRequest,
    VendorCreateRequest,
    VendorDetailResponse,
    VendorDirectoryItem,
    VendorPaymentCreateRequest,
    VendorPaymentResponse,
    VendorPaymentVoidRequest,
    VendorStatementResponse,
    VendorStatementRow,
    VendorSummaryResponse,
    VendorUpdateRequest,
)
from app.services.booking_exports import sanitize_excel_cell
from app.services.public_catalog import format_paise


def _to_paise(amount_inr: Decimal) -> int:
    paise = amount_inr * 100
    if paise != paise.to_integral_value():
        raise AppError("Amount can have at most 2 decimal places.", status_code=422)
    return int(paise)


def _expense_category_for_vendor(vendor_category: str) -> str:
    return VENDOR_BILL_TO_EXPENSE_CATEGORY.get(vendor_category, "OTHER")


def _bill_note(vendor_name: str, description: str) -> str:
    return f"{vendor_name} · {description}"[:300]


def _payment_response(payment: VendorPayment) -> VendorPaymentResponse:
    return VendorPaymentResponse(
        id=payment.id,
        bill_id=payment.bill_id,
        amount_paise=payment.amount_paise,
        method=payment.method,
        reference=payment.reference,
        paid_on=payment.paid_on,
        idempotency_key=payment.idempotency_key,
        created_by_admin_id=payment.created_by_admin_id,
        created_at=payment.created_at,
        voided_at=payment.voided_at,
        voided_by_admin_id=payment.voided_by_admin_id,
        void_reason=payment.void_reason,
    )


def _bill_response(
    bill: VendorBill, payments: list[VendorPayment]
) -> VendorBillResponse:
    paid = sum(p.amount_paise for p in payments if p.voided_at is None)
    outstanding = 0 if bill.cancelled_at is not None else max(0, bill.amount_paise - paid)
    return VendorBillResponse(
        id=bill.id,
        vendor_id=bill.vendor_id,
        batch_id=bill.batch_id,
        bill_number=bill.bill_number,
        description=bill.description,
        amount_paise=bill.amount_paise,
        paid_paise=paid,
        outstanding_paise=outstanding,
        bill_date=bill.bill_date,
        due_date=bill.due_date,
        finance_entry_id=bill.finance_entry_id,
        created_by_admin_id=bill.created_by_admin_id,
        cancelled_at=bill.cancelled_at,
        created_at=bill.created_at,
        updated_at=bill.updated_at,
        payments=[_payment_response(p) for p in payments],
    )


async def _vendor_totals_map(
    db: AsyncSession, vendor_ids: list[uuid.UUID]
) -> dict[uuid.UUID, tuple[int, int, int, int]]:
    """Compute (billed, paid, outstanding, overdue) paise per vendor in one grouped query."""
    if not vendor_ids:
        return {}
    today = today_ist()
    paid_sub = (
        select(
            VendorPayment.bill_id.label("bill_id"),
            func.sum(VendorPayment.amount_paise).label("paid_paise"),
        )
        .where(VendorPayment.voided_at.is_(None))
        .group_by(VendorPayment.bill_id)
        .subquery()
    )
    paid_expr = func.coalesce(paid_sub.c.paid_paise, 0)
    balance_expr = VendorBill.amount_paise - paid_expr

    rows = (
        await db.execute(
            select(
                VendorBill.vendor_id,
                func.coalesce(func.sum(VendorBill.amount_paise), 0),
                func.coalesce(func.sum(paid_expr), 0),
                func.coalesce(
                    func.sum(case((balance_expr > 0, balance_expr), else_=0)),
                    0,
                ),
                func.coalesce(
                    func.sum(
                        case(
                            (
                                (VendorBill.due_date.is_not(None))
                                & (VendorBill.due_date < today)
                                & (balance_expr > 0),
                                balance_expr,
                            ),
                            else_=0,
                        )
                    ),
                    0,
                ),
            )
            .outerjoin(paid_sub, paid_sub.c.bill_id == VendorBill.id)
            .where(
                VendorBill.vendor_id.in_(vendor_ids),
                VendorBill.cancelled_at.is_(None),
            )
            .group_by(VendorBill.vendor_id)
        )
    ).all()
    return {
        vid: (int(billed), int(paid), int(outstanding), int(overdue))
        for vid, billed, paid, outstanding, overdue in rows
    }


def _summary_response(
    vendor: Vendor, totals: tuple[int, int, int, int]
) -> VendorSummaryResponse:
    billed, paid, outstanding, overdue = totals
    return VendorSummaryResponse(
        id=vendor.id,
        name=vendor.name,
        category=vendor.category,
        contact_name=vendor.contact_name,
        phone=vendor.phone,
        payment_details=vendor.payment_details,
        notes=vendor.notes,
        is_active=vendor.is_active,
        billed_paise=billed,
        paid_paise=paid,
        outstanding_paise=outstanding,
        overdue_paise=overdue,
        created_at=vendor.created_at,
        updated_at=vendor.updated_at,
    )


async def list_vendors(
    db: AsyncSession,
    *,
    include_inactive: bool = False,
    category: str | None = None,
    search: str | None = None,
) -> list[VendorSummaryResponse]:
    stmt = select(Vendor).order_by(Vendor.is_active.desc(), Vendor.name.asc())
    if not include_inactive:
        stmt = stmt.where(Vendor.is_active.is_(True))
    if category:
        stmt = stmt.where(Vendor.category == category.strip().upper())
    if search:
        term = search.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        pattern = f"%{term}%"
        stmt = stmt.where(
            or_(
                Vendor.name.ilike(pattern, escape="\\"),
                Vendor.contact_name.ilike(pattern, escape="\\"),
                Vendor.phone.ilike(pattern, escape="\\"),
            )
        )
    vendors = list((await db.execute(stmt)).scalars())
    totals_map = await _vendor_totals_map(db, [v.id for v in vendors])
    return [_summary_response(v, totals_map.get(v.id, (0, 0, 0, 0))) for v in vendors]


async def list_vendor_directory(
    db: AsyncSession,
    *,
    category: str | None = None,
) -> list[VendorDirectoryItem]:
    """Logistics-safe active vendor contact list without payment details or financial totals."""
    stmt = (
        select(Vendor.id, Vendor.name, Vendor.category, Vendor.contact_name, Vendor.phone)
        .where(Vendor.is_active.is_(True))
        .order_by(Vendor.category.asc(), Vendor.name.asc())
    )
    if category:
        stmt = stmt.where(Vendor.category == category.strip().upper())
    rows = (await db.execute(stmt)).all()
    return [
        VendorDirectoryItem(
            id=vid, name=name, category=cat, contact_name=contact, phone=phone
        )
        for vid, name, cat, contact, phone in rows
    ]


async def get_vendor_detail(db: AsyncSession, vendor_id: uuid.UUID) -> VendorDetailResponse:
    vendor = await db.get(Vendor, vendor_id)
    if vendor is None:
        raise NotFoundError("Vendor was not found.")
    totals = (await _vendor_totals_map(db, [vendor.id])).get(vendor.id, (0, 0, 0, 0))
    bills = list(
        (
            await db.execute(
                select(VendorBill)
                .where(VendorBill.vendor_id == vendor.id)
                .order_by(VendorBill.bill_date.desc(), VendorBill.created_at.desc())
            )
        ).scalars()
    )
    payments_by_bill: dict[uuid.UUID, list[VendorPayment]] = defaultdict(list)
    if bills:
        bill_ids = [b.id for b in bills]
        payments = (
            await db.execute(
                select(VendorPayment)
                .where(VendorPayment.bill_id.in_(bill_ids))
                .order_by(VendorPayment.paid_on.asc(), VendorPayment.created_at.asc())
            )
        ).scalars()
        for payment in payments:
            payments_by_bill[payment.bill_id].append(payment)
    summary = _summary_response(vendor, totals)
    return VendorDetailResponse(
        **summary.model_dump(),
        bills=[_bill_response(b, payments_by_bill.get(b.id, [])) for b in bills],
    )


async def create_vendor(
    db: AsyncSession, payload: VendorCreateRequest, *, admin: AdminUser
) -> VendorSummaryResponse:
    vendor = Vendor(
        name=payload.name,
        category=payload.category,
        contact_name=payload.contact_name,
        phone=payload.phone,
        payment_details=payload.payment_details,
        notes=payload.notes,
        is_active=True,
    )
    db.add(vendor)
    await db.flush()
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="vendor.created",
            resource_type="vendor",
            resource_id=str(vendor.id),
            details={
                "name": vendor.name,
                "category": vendor.category,
                "has_payment_details": bool(vendor.payment_details),
            },
        )
    )
    await db.commit()
    await db.refresh(vendor)
    return _summary_response(vendor, (0, 0, 0, 0))


async def update_vendor(
    db: AsyncSession,
    vendor_id: uuid.UUID,
    payload: VendorUpdateRequest,
    *,
    admin: AdminUser,
) -> VendorSummaryResponse:
    vendor = (
        await db.execute(select(Vendor).where(Vendor.id == vendor_id).with_for_update())
    ).scalar_one_or_none()
    if vendor is None:
        raise NotFoundError("Vendor was not found.")

    fields = payload.model_fields_set
    changed_fields: list[str] = []
    for attr in ("name", "category", "is_active"):
        if attr in fields and getattr(payload, attr) is not None:
            setattr(vendor, attr, getattr(payload, attr))
            changed_fields.append(attr)
    for attr in ("contact_name", "phone", "payment_details", "notes"):
        if attr in fields:
            setattr(vendor, attr, getattr(payload, attr))
            changed_fields.append(attr)

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="vendor.updated",
            resource_type="vendor",
            resource_id=str(vendor.id),
            details={
                "fields": sorted(changed_fields),
                "is_active": vendor.is_active,
            },
        )
    )
    await db.commit()
    await db.refresh(vendor)
    totals = (await _vendor_totals_map(db, [vendor.id])).get(vendor.id, (0, 0, 0, 0))
    return _summary_response(vendor, totals)


async def create_vendor_bill(
    db: AsyncSession,
    vendor_id: uuid.UUID,
    payload: VendorBillCreateRequest,
    *,
    admin: AdminUser,
) -> VendorBillResponse:
    vendor = await db.get(Vendor, vendor_id)
    if vendor is None:
        raise NotFoundError("Vendor was not found.")
    if payload.batch_id is not None and await db.get(Batch, payload.batch_id) is None:
        raise NotFoundError("Batch was not found.")

    amount_paise = _to_paise(payload.amount_inr)
    bill_date = payload.bill_date or today_ist()
    if payload.due_date is not None and payload.due_date < bill_date:
        raise AppError("dueDate cannot be before billDate.", status_code=422)

    finance_entry_id: uuid.UUID | None = None
    if payload.batch_id is not None:
        entry = FinanceEntry(
            kind=FinanceEntryKind.EXPENSE.value,
            category=_expense_category_for_vendor(vendor.category),
            batch_id=payload.batch_id,
            amount_paise=amount_paise,
            entry_date=bill_date,
            note=_bill_note(vendor.name, payload.description),
            approval_status=FinanceApprovalStatus.APPROVED.value,
            created_by_admin_id=admin.id,
            updated_by_admin_id=admin.id,
        )
        db.add(entry)
        await db.flush()
        finance_entry_id = entry.id

    bill = VendorBill(
        vendor_id=vendor.id,
        batch_id=payload.batch_id,
        bill_number=payload.bill_number,
        description=payload.description,
        amount_paise=amount_paise,
        bill_date=bill_date,
        due_date=payload.due_date,
        finance_entry_id=finance_entry_id,
        created_by_admin_id=admin.id,
    )
    db.add(bill)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise ConflictError(
            "A bill with this bill number already exists for this vendor."
        ) from exc

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="vendor.bill_created",
            resource_type="vendor_bill",
            resource_id=str(bill.id),
            details={
                "vendor_id": str(vendor.id),
                "batch_id": str(bill.batch_id) if bill.batch_id else None,
                "amount_paise": bill.amount_paise,
                "bill_date": bill.bill_date.isoformat(),
                "finance_entry_id": str(bill.finance_entry_id) if bill.finance_entry_id else None,
            },
        )
    )
    await db.commit()
    await db.refresh(bill)
    return _bill_response(bill, [])


async def _bill_paid_total(db: AsyncSession, bill_id: uuid.UUID) -> int:
    return int(
        await db.scalar(
            select(func.coalesce(func.sum(VendorPayment.amount_paise), 0)).where(
                VendorPayment.bill_id == bill_id,
                VendorPayment.voided_at.is_(None),
            )
        )
        or 0
    )


async def update_vendor_bill(
    db: AsyncSession,
    bill_id: uuid.UUID,
    payload: VendorBillUpdateRequest,
    *,
    admin: AdminUser,
) -> VendorBillResponse:
    bill = (
        await db.execute(select(VendorBill).where(VendorBill.id == bill_id).with_for_update())
    ).scalar_one_or_none()
    if bill is None:
        raise NotFoundError("Vendor bill was not found.")
    if bill.cancelled_at is not None:
        raise ConflictError("Cancelled bills cannot be edited.")
    if await _bill_paid_total(db, bill.id) > 0:
        raise ConflictError("Cannot edit a bill that already has payments recorded.")

    vendor = await db.get(Vendor, bill.vendor_id)
    assert vendor is not None
    fields = payload.model_fields_set
    if "batch_id" in fields:
        if payload.batch_id is not None and await db.get(Batch, payload.batch_id) is None:
            raise NotFoundError("Batch was not found.")
        bill.batch_id = payload.batch_id
    if "bill_number" in fields:
        bill.bill_number = payload.bill_number
    if "description" in fields and payload.description is not None:
        bill.description = payload.description
    if "amount_inr" in fields and payload.amount_inr is not None:
        bill.amount_paise = _to_paise(payload.amount_inr)
    if "bill_date" in fields and payload.bill_date is not None:
        bill.bill_date = payload.bill_date
    if "due_date" in fields:
        bill.due_date = payload.due_date
    if bill.due_date is not None and bill.due_date < bill.bill_date:
        raise AppError("dueDate cannot be before billDate.", status_code=422)

    # Keep the linked batch expense entry in sync so batch P&L always counts the cost once.
    if bill.batch_id is not None:
        if bill.finance_entry_id is not None:
            with db.no_autoflush:  # the flush below reports a duplicate bill number
                entry = await db.get(FinanceEntry, bill.finance_entry_id)
            if entry is not None:
                entry.batch_id = bill.batch_id
                entry.amount_paise = bill.amount_paise
                entry.entry_date = bill.bill_date
                entry.note = _bill_note(vendor.name, bill.description)
                entry.updated_by_admin_id = admin.id
        else:
            entry = FinanceEntry(
                kind=FinanceEntryKind.EXPENSE.value,
                category=_expense_category_for_vendor(vendor.category),
                batch_id=bill.batch_id,
                amount_paise=bill.amount_paise,
                entry_date=bill.bill_date,
                note=_bill_note(vendor.name, bill.description),
                approval_status=FinanceApprovalStatus.APPROVED.value,
                created_by_admin_id=admin.id,
                updated_by_admin_id=admin.id,
            )
            db.add(entry)
            await db.flush()
            bill.finance_entry_id = entry.id
    elif bill.finance_entry_id is not None:
        with db.no_autoflush:  # the flush below reports a duplicate bill number
            old_entry = await db.get(FinanceEntry, bill.finance_entry_id)
        bill.finance_entry_id = None
        if old_entry is not None:
            await db.delete(old_entry)

    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise ConflictError(
            "A bill with this bill number already exists for this vendor."
        ) from exc

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="vendor.bill_updated",
            resource_type="vendor_bill",
            resource_id=str(bill.id),
            details={
                "vendor_id": str(bill.vendor_id),
                "batch_id": str(bill.batch_id) if bill.batch_id else None,
                "amount_paise": bill.amount_paise,
            },
        )
    )
    await db.commit()
    await db.refresh(bill)
    return _bill_response(bill, [])


async def cancel_vendor_bill(
    db: AsyncSession, bill_id: uuid.UUID, *, admin: AdminUser
) -> VendorBillResponse:
    bill = (
        await db.execute(select(VendorBill).where(VendorBill.id == bill_id).with_for_update())
    ).scalar_one_or_none()
    if bill is None:
        raise NotFoundError("Vendor bill was not found.")
    if bill.cancelled_at is not None:
        raise ConflictError("This bill is already cancelled.")
    if await _bill_paid_total(db, bill.id) > 0:
        raise ConflictError("Cannot cancel a bill that already has payments recorded.")

    linked_entry_id = bill.finance_entry_id
    bill.cancelled_at = datetime.now(UTC)
    bill.finance_entry_id = None
    if linked_entry_id is not None:
        entry = await db.get(FinanceEntry, linked_entry_id)
        if entry is not None:
            await db.delete(entry)

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="vendor.bill_cancelled",
            resource_type="vendor_bill",
            resource_id=str(bill.id),
            details={
                "vendor_id": str(bill.vendor_id),
                "amount_paise": bill.amount_paise,
                "removed_finance_entry_id": str(linked_entry_id) if linked_entry_id else None,
            },
        )
    )
    await db.commit()
    await db.refresh(bill)
    return _bill_response(bill, [])


async def record_vendor_payment(
    db: AsyncSession,
    bill_id: uuid.UUID,
    payload: VendorPaymentCreateRequest,
    *,
    idempotency_key: str,
    admin: AdminUser,
) -> VendorPaymentResponse:
    key = idempotency_key.strip()
    if not key or len(key) > 64:
        raise AppError(
            "Idempotency-Key header is required and must be 1 to 64 characters.",
            status_code=422,
        )

    amount_paise = _to_paise(payload.amount_inr)
    paid_on = payload.paid_on or today_ist()
    if paid_on > today_ist():
        raise AppError("paidOn cannot be in the future.", status_code=422)

    bill = (
        await db.execute(select(VendorBill).where(VendorBill.id == bill_id).with_for_update())
    ).scalar_one_or_none()
    if bill is None:
        raise NotFoundError("Vendor bill was not found.")

    # Checked under the bill lock, so a double tap replays instead of failing as an overpayment.
    existing = await db.scalar(
        select(VendorPayment).where(VendorPayment.idempotency_key == key)
    )
    if existing is not None:
        if existing.voided_at is not None:
            raise ConflictError(
                "That payment was cancelled. Record it again as a new payment."
            )
        if existing.bill_id != bill_id or existing.amount_paise != amount_paise:
            raise ConflictError("Idempotency-Key was already used for a different payment.")
        return _payment_response(existing)
    if bill.cancelled_at is not None:
        raise ConflictError("Cannot record payment on a cancelled bill.")

    paid_so_far = await _bill_paid_total(db, bill.id)
    if paid_so_far + amount_paise > bill.amount_paise:
        remaining = format_paise(max(0, bill.amount_paise - paid_so_far))
        raise ConflictError(
            f"Payment exceeds remaining bill balance ({remaining})."
        )

    payment = VendorPayment(
        bill_id=bill.id,
        amount_paise=amount_paise,
        method=payload.method,
        reference=payload.reference,
        paid_on=paid_on,
        idempotency_key=key,
        created_by_admin_id=admin.id,
    )
    db.add(payment)
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="vendor.payment_recorded",
            resource_type="vendor_bill",
            resource_id=str(bill.id),
            details={
                "vendor_id": str(bill.vendor_id),
                "amount_paise": amount_paise,
                "method": payload.method,
                "paid_on": payment.paid_on.isoformat(),
            },
        )
    )
    try:
        await db.commit()
    except IntegrityError as exc:
        # Only possible when the same key was used at the same moment on another bill.
        await db.rollback()
        raise ConflictError("Idempotency-Key was already used for a different payment.") from exc

    await db.refresh(payment)
    return _payment_response(payment)


async def void_vendor_payment(
    db: AsyncSession,
    payment_id: uuid.UUID,
    payload: VendorPaymentVoidRequest,
    *,
    admin: AdminUser,
) -> VendorPaymentResponse:
    """Soft-void an append-only vendor payment. Locks the bill row first (same as recording)."""
    bill_id = await db.scalar(
        select(VendorPayment.bill_id).where(VendorPayment.id == payment_id)
    )
    if bill_id is None:
        raise NotFoundError("Vendor payment was not found.")

    bill = (
        await db.execute(select(VendorBill).where(VendorBill.id == bill_id).with_for_update())
    ).scalar_one_or_none()
    if bill is None:
        raise NotFoundError("Vendor bill was not found.")

    payment = (
        await db.execute(
            select(VendorPayment)
            .where(VendorPayment.id == payment_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if payment is None:
        raise NotFoundError("Vendor payment was not found.")
    if payment.voided_at is not None:
        raise ConflictError("This payment is already cancelled.")

    payment.voided_at = datetime.now(UTC)
    payment.voided_by_admin_id = admin.id
    payment.void_reason = payload.reason
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="vendor.payment_voided",
            resource_type="vendor_bill",
            resource_id=str(bill.id),
            details={
                "payment_id": str(payment.id),
                "vendor_id": str(bill.vendor_id),
                "amount_paise": payment.amount_paise,
                "reason": payload.reason,
            },
        )
    )
    await db.commit()
    await db.refresh(payment)
    return _payment_response(payment)


async def get_vendor_statement(
    db: AsyncSession,
    vendor_id: uuid.UUID,
    *,
    from_date: date | None = None,
    to_date: date | None = None,
) -> VendorStatementResponse:
    vendor = await db.get(Vendor, vendor_id)
    if vendor is None:
        raise NotFoundError("Vendor was not found.")
    end_date = to_date or today_ist()
    if from_date is not None and from_date > end_date:
        raise AppError("from date cannot be after to date.", status_code=422)

    bills = list(
        (
            await db.execute(
                select(VendorBill).where(
                    VendorBill.vendor_id == vendor.id,
                    VendorBill.cancelled_at.is_(None),
                    VendorBill.bill_date <= end_date,
                )
            )
        ).scalars()
    )
    payments = list(
        (
            await db.execute(
                select(VendorPayment)
                .join(VendorBill, VendorBill.id == VendorPayment.bill_id)
                .where(
                    VendorBill.vendor_id == vendor.id,
                    VendorBill.cancelled_at.is_(None),
                    VendorPayment.voided_at.is_(None),
                    VendorPayment.paid_on <= end_date,
                )
            )
        ).scalars()
    )

    opening = 0
    raw_items: list[tuple[date, int, datetime, str, VendorStatementRow]] = []

    for bill in bills:
        if from_date is not None and bill.bill_date < from_date:
            opening += bill.amount_paise
        else:
            raw_items.append(
                (
                    bill.bill_date,
                    0,
                    bill.created_at,
                    str(bill.id),
                    VendorStatementRow(
                        entry_date=bill.bill_date,
                        entry_type="BILL",
                        reference=bill.bill_number,
                        description=bill.description,
                        bill_paise=bill.amount_paise,
                        payment_paise=0,
                        running_balance_paise=0,
                    ),
                )
            )

    for payment in payments:
        if from_date is not None and payment.paid_on < from_date:
            opening -= payment.amount_paise
        else:
            raw_items.append(
                (
                    payment.paid_on,
                    1,
                    payment.created_at,
                    str(payment.id),
                    VendorStatementRow(
                        entry_date=payment.paid_on,
                        entry_type="PAYMENT",
                        reference=payment.reference,
                        description=f"Payment ({payment.method})",
                        bill_paise=0,
                        payment_paise=payment.amount_paise,
                        running_balance_paise=0,
                    ),
                )
            )

    raw_items.sort(key=lambda item: (item[0], item[1], item[2], item[3]))
    running = opening
    rows: list[VendorStatementRow] = []
    for _, _, _, _, row in raw_items:
        running += row.bill_paise - row.payment_paise
        row.running_balance_paise = running
        rows.append(row)

    return VendorStatementResponse(
        vendor_id=vendor.id,
        vendor_name=vendor.name,
        from_date=from_date,
        to_date=end_date,
        opening_balance_paise=opening,
        closing_balance_paise=running,
        rows=rows,
    )


def build_vendor_statement_xlsx(statement: VendorStatementResponse) -> bytes:
    """Export a vendor ledger statement to Excel with formula-injection sanitization."""
    wb = openpyxl.Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "Vendor Statement"
    header_fill = PatternFill(start_color="143326", end_color="143326", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True)

    ws.append(["Vendor", sanitize_excel_cell(statement.vendor_name)])
    ws.append(
        [
            "Period",
            sanitize_excel_cell(
                f"{statement.from_date.isoformat() if statement.from_date else 'Start'}"
                f" to {statement.to_date.isoformat()}"
            ),
        ]
    )
    ws.append(["Opening Balance (INR)", statement.opening_balance_paise / 100])
    ws.append([])

    headers = [
        "Date",
        "Type",
        "Reference",
        "Description",
        "Bill (INR)",
        "Payment (INR)",
        "Balance (INR)",
    ]
    ws.append(headers)
    header_row = ws.max_row
    for cell in ws[header_row]:
        cell.fill = header_fill
        cell.font = header_font

    for row in statement.rows:
        ws.append(
            [
                row.entry_date.isoformat(),
                row.entry_type,
                sanitize_excel_cell(row.reference or ""),
                sanitize_excel_cell(row.description),
                row.bill_paise / 100 if row.bill_paise else 0,
                row.payment_paise / 100 if row.payment_paise else 0,
                row.running_balance_paise / 100,
            ]
        )

    ws.append([])
    ws.append(["Closing Balance (INR)", "", "", "", "", "", statement.closing_balance_paise / 100])
    ws.cell(row=ws.max_row, column=1).font = Font(bold=True)
    ws.cell(row=ws.max_row, column=7).font = Font(bold=True)

    for col_letter, width in zip("ABCDEFG", (14, 10, 20, 38, 14, 14, 16), strict=True):
        ws.column_dimensions[col_letter].width = width

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
