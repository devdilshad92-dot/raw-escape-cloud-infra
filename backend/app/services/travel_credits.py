"""Travel credit: money owed back to a customer, kept for a later trek instead of refunded.

Credit is a promise, not cash. Giving it never adds income, and using it lowers what the new
booking still owes without recording a payment.
"""

import calendar
import secrets
import uuid
from datetime import date

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import today_ist
from app.core.exceptions import ConflictError, NotFoundError
from app.models import (
    TRAVELLING_STATUSES,
    AdminUser,
    AuditLog,
    Booking,
    BookingCancellation,
    Customer,
    SiteSettings,
    TravelCredit,
    TravelCreditEntry,
    TravelCreditEntryKind,
)
from app.schemas.travel_credit import (
    BookingCreditsResponse,
    BookingCreditUse,
    TravelCreditConfig,
    TravelCreditIssueRequest,
    TravelCreditListResponse,
    TravelCreditResponse,
)
from app.services.cancellations import load_booking, refundable_for_cancellation
from app.services.customers import link_customer
from app.services.pauses import is_paused
from app.services.split_payments import has_active_split, split_active_error

# No 0/O or 1/I/L: staff read these out over the phone.
_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
_USED_KINDS = {TravelCreditEntryKind.REDEEM.value, TravelCreditEntryKind.RESTORE.value}


def _audit(
    db: AsyncSession, admin: AdminUser, action: str, booking_id: uuid.UUID, **details: object
) -> None:
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action=action,
            resource_type="booking",
            resource_id=str(booking_id),
            details=details,
        )
    )


async def _settings_row(db: AsyncSession) -> SiteSettings | None:
    return await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))


async def get_travel_credit_config(db: AsyncSession) -> TravelCreditConfig:
    row = await _settings_row(db)
    return TravelCreditConfig.model_validate((row.travel_credit_config if row else None) or {})


async def update_travel_credit_config(
    db: AsyncSession, payload: TravelCreditConfig, *, admin: AdminUser
) -> TravelCreditConfig:
    row = await _settings_row(db)
    if row is None:
        raise NotFoundError("Site settings have not been initialized yet.")
    before = row.travel_credit_config
    row.travel_credit_config = payload.model_dump(mode="json")
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="travel_credit.settings_updated",
            resource_type="site_settings",
            resource_id=str(row.id),
            details={"before": before, "after": row.travel_credit_config},
        )
    )
    await db.commit()
    return payload


def add_months(day: date, months: int) -> date:
    year, month0 = divmod(day.year * 12 + day.month - 1 + months, 12)
    return date(year, month0 + 1, min(day.day, calendar.monthrange(year, month0 + 1)[1]))


def _left_paise(credit: TravelCredit) -> int:
    return sum(e.amount_paise for e in credit.entries)


def available_paise(credit: TravelCredit, today: date) -> int:
    if credit.cancelled_at is not None or credit.expires_on < today:
        return 0
    return max(0, _left_paise(credit))


def _to_response(
    credit: TravelCredit, *, customer_name: str, reference: str, today: date
) -> TravelCreditResponse:
    left = _left_paise(credit)
    if credit.cancelled_at is not None:
        status = "CANCELLED"
    elif left <= 0:
        status = "USED"
    elif credit.expires_on < today:
        status = "EXPIRED"
    else:
        status = "ACTIVE"
    return TravelCreditResponse(
        id=credit.id,
        code=credit.code,
        customer_id=credit.customer_id,
        customer_name=customer_name,
        source_booking_id=credit.source_booking_id,
        source_reference=reference,
        status=status,
        issued_paise=sum(
            e.amount_paise for e in credit.entries if e.kind == TravelCreditEntryKind.ISSUE.value
        ),
        used_paise=-sum(e.amount_paise for e in credit.entries if e.kind in _USED_KINDS),
        available_paise=available_paise(credit, today),
        expires_on=credit.expires_on,
        note=credit.note,
        created_at=credit.created_at,
    )


def _credit_query():  # type: ignore[no-untyped-def]
    return (
        select(TravelCredit, Customer.full_name, Booking.public_reference)
        .join(Customer, Customer.id == TravelCredit.customer_id)
        .join(Booking, Booking.id == TravelCredit.source_booking_id)
        .options(selectinload(TravelCredit.entries))
        .execution_options(populate_existing=True)
    )


async def booking_credits(db: AsyncSession, booking_id: uuid.UUID) -> BookingCreditsResponse:
    booking = await db.get(Booking, booking_id, populate_existing=True)
    if booking is None:
        raise NotFoundError("Booking was not found.")
    config = await get_travel_credit_config(db)
    paused = await is_paused(db, "travel_credit_paused")
    today = today_ist()
    issued = (
        await db.execute(_credit_query().where(TravelCredit.source_booking_id == booking_id))
    ).all()
    usable = (
        (
            await db.execute(
                _credit_query()
                .where(
                    TravelCredit.customer_id == booking.customer_id,
                    TravelCredit.cancelled_at.is_(None),
                    TravelCredit.expires_on >= today,
                )
                .order_by(TravelCredit.expires_on, TravelCredit.created_at)
            )
        ).all()
        if booking.customer_id is not None
        else []
    )
    applied = (
        await db.execute(
            select(
                TravelCredit.id, TravelCredit.code, func.sum(TravelCreditEntry.amount_paise)
            )
            .join(TravelCreditEntry, TravelCreditEntry.credit_id == TravelCredit.id)
            .where(
                TravelCreditEntry.booking_id == booking_id,
                TravelCreditEntry.kind.in_(_USED_KINDS),
            )
            .group_by(TravelCredit.id, TravelCredit.code)
        )
    ).all()
    owes = booking.status in TRAVELLING_STATUSES
    return BookingCreditsResponse(
        enabled=config.enabled and not paused,
        applied_paise=booking.credit_applied_paise,
        applied=[
            BookingCreditUse(credit_id=c_id, code=code, amount_paise=-int(total))
            for c_id, code, total in applied
            if total < 0
        ],
        balance_due_inr=booking.balance_due_inr if owes else 0,
        issued=[
            _to_response(c, customer_name=name, reference=ref, today=today)
            for c, name, ref in issued
        ],
        usable=[
            _to_response(c, customer_name=name, reference=ref, today=today)
            for c, name, ref in usable
            if not paused and available_paise(c, today) > 0
        ],
    )


async def _already_done(db: AsyncSession, booking_id: uuid.UUID, key: str) -> bool:
    found = await db.scalar(
        select(TravelCreditEntry.id).where(
            TravelCreditEntry.booking_id == booking_id, TravelCreditEntry.idempotency_key == key
        )
    )
    return found is not None


async def _lock_credit(db: AsyncSession, credit_id: uuid.UUID) -> TravelCredit:
    # Lock the credit first: entries read before the lock could miss another redemption.
    locked = await db.scalar(
        select(TravelCredit.id).where(TravelCredit.id == credit_id).with_for_update()
    )
    if locked is None:
        raise NotFoundError("Travel credit was not found.")
    credit = await db.scalar(
        select(TravelCredit)
        .options(selectinload(TravelCredit.entries))
        .where(TravelCredit.id == credit_id)
        .execution_options(populate_existing=True)
    )
    assert credit is not None
    return credit


async def issue_credit(
    db: AsyncSession,
    booking_id: uuid.UUID,
    payload: TravelCreditIssueRequest,
    *,
    idempotency_key: str,
    admin: AdminUser,
) -> BookingCreditsResponse:
    """Turn some or all of a cancellation's refundable money into credit."""
    booking = await load_booking(db, booking_id, for_update=True)
    if await _already_done(db, booking.id, idempotency_key):
        return await booking_credits(db, booking.id)
    if await is_paused(db, "travel_credit_paused"):
        raise ConflictError("Travel credit is paused for now.")
    config = await get_travel_credit_config(db)
    if not config.enabled or config.valid_months is None:
        raise ConflictError("Travel credit is switched off. A super admin can switch it on.")
    left = await refundable_for_cancellation(db, booking, payload.cancellation_id)
    if payload.amount_paise > left:
        raise ConflictError(f"Only ₹{left / 100:,.2f} is left to return for this cancellation.")
    customer_id = booking.customer_id or await link_customer(db, booking)
    if customer_id is None:
        raise ConflictError("Add a valid phone number to the booking before giving credit.")

    credit = TravelCredit(
        id=uuid.uuid4(),
        code="RC-" + "".join(secrets.choice(_CODE_ALPHABET) for _ in range(10)),
        customer_id=customer_id,
        source_booking_id=booking.id,
        cancellation_id=payload.cancellation_id,
        expires_on=add_months(today_ist(), config.valid_months),
        note=payload.note,
        created_by_admin_id=admin.id,
    )
    db.add(credit)
    await db.flush()
    db.add(
        TravelCreditEntry(
            credit_id=credit.id,
            booking_id=booking.id,
            kind=TravelCreditEntryKind.ISSUE.value,
            amount_paise=payload.amount_paise,
            idempotency_key=idempotency_key,
            created_by_admin_id=admin.id,
        )
    )
    cancellation = await db.get(BookingCancellation, payload.cancellation_id)
    assert cancellation is not None
    cancellation.credited_paise += payload.amount_paise
    booking.credit_issued_paise += payload.amount_paise
    _audit(
        db,
        admin,
        "travel_credit.issued",
        booking.id,
        credit_id=str(credit.id),
        amount_paise=payload.amount_paise,
        expires_on=credit.expires_on.isoformat(),
    )
    await db.commit()
    return await booking_credits(db, booking.id)


async def redeem_credit(
    db: AsyncSession,
    booking_id: uuid.UUID,
    *,
    credit_id: uuid.UUID,
    amount_inr: int,
    idempotency_key: str,
    admin: AdminUser,
) -> BookingCreditsResponse:
    """Use credit towards the balance of the same customer's confirmed booking."""
    booking = await load_booking(db, booking_id, for_update=True)
    if await has_active_split(db, booking.id):
        raise split_active_error()
    if await _already_done(db, booking.id, idempotency_key):
        return await booking_credits(db, booking.id)
    if await is_paused(db, "travel_credit_paused"):
        raise ConflictError("Travel credit is paused for now.")
    if booking.status not in TRAVELLING_STATUSES:
        raise ConflictError("Credit can only be used on a confirmed booking.")
    if amount_inr > booking.balance_due_inr:
        raise ConflictError(f"This booking owes only ₹{booking.balance_due_inr:,}.")
    credit = await _lock_credit(db, credit_id)
    if booking.customer_id is None or credit.customer_id != booking.customer_id:
        raise ConflictError("This credit belongs to another customer.")
    if amount_inr * 100 > available_paise(credit, today_ist()):
        raise ConflictError("This credit has expired or does not have enough left.")

    db.add(
        TravelCreditEntry(
            credit_id=credit.id,
            booking_id=booking.id,
            kind=TravelCreditEntryKind.REDEEM.value,
            amount_paise=-amount_inr * 100,
            idempotency_key=idempotency_key,
            created_by_admin_id=admin.id,
        )
    )
    booking.credit_applied_paise += amount_inr * 100
    booking.balance_due_inr -= amount_inr
    if booking.balance_due_inr == 0:
        booking.balance_paid_at = func.now()
    _audit(
        db,
        admin,
        "travel_credit.redeemed",
        booking.id,
        credit_id=str(credit.id),
        amount_paise=amount_inr * 100,
    )
    await db.commit()
    return await booking_credits(db, booking.id)


async def restore_credit(
    db: AsyncSession, booking_id: uuid.UUID, *, credit_id: uuid.UUID, admin: AdminUser
) -> BookingCreditsResponse:
    """Take a credit off a booking that is still going ahead; the booking owes that money again."""
    booking = await load_booking(db, booking_id, for_update=True)
    if await has_active_split(db, booking.id):
        raise split_active_error()
    if booking.status not in TRAVELLING_STATUSES:
        raise ConflictError("This booking is closed. Give new credit from its cancellation.")
    credit = await _lock_credit(db, credit_id)
    used = -sum(
        e.amount_paise
        for e in credit.entries
        if e.booking_id == booking.id and e.kind in _USED_KINDS
    )
    if used <= 0:
        raise ConflictError("This credit is not used on this booking.")
    # Seats cancelled since may have returned part of it, so never ask for more than the price.
    amount_inr = used // 100
    if used > booking.credit_applied_paise or (
        booking.balance_due_inr + booking.upfront_amount_inr + amount_inr
        > booking.total_amount_inr
    ):
        raise ConflictError("The booking has changed since this credit was used.")
    db.add(
        TravelCreditEntry(
            credit_id=credit.id,
            booking_id=booking.id,
            kind=TravelCreditEntryKind.RESTORE.value,
            amount_paise=used,
            created_by_admin_id=admin.id,
        )
    )
    booking.credit_applied_paise -= used
    booking.balance_due_inr += amount_inr
    booking.balance_paid_at = None
    _audit(
        db,
        admin,
        "travel_credit.restored",
        booking.id,
        credit_id=str(credit.id),
        amount_paise=used,
    )
    await db.commit()
    return await booking_credits(db, booking.id)


async def cancel_credit(
    db: AsyncSession, credit_id: uuid.UUID, *, reason: str, admin: AdminUser
) -> TravelCreditResponse:
    """Withdraw what is left of a credit. The customer is owed that money as a refund again."""
    source_id = await db.scalar(
        select(TravelCredit.source_booking_id).where(TravelCredit.id == credit_id)
    )
    if source_id is None:
        raise NotFoundError("Travel credit was not found.")
    # Same order as giving and using credit: booking, then credit.
    booking = await load_booking(db, source_id, for_update=True)
    credit = await _lock_credit(db, credit_id)
    if credit.cancelled_at is not None:
        raise ConflictError("This credit is already cancelled.")
    left = _left_paise(credit)
    if left <= 0:
        raise ConflictError("This credit has been used, so there is nothing to cancel.")
    cancellation = await db.get(
        BookingCancellation, credit.cancellation_id, populate_existing=True
    )
    assert cancellation is not None
    db.add(
        TravelCreditEntry(
            credit_id=credit.id,
            booking_id=booking.id,
            kind=TravelCreditEntryKind.CANCEL.value,
            amount_paise=-left,
            note=reason,
            created_by_admin_id=admin.id,
        )
    )
    credit.cancelled_at = func.now()
    cancellation.credited_paise -= left
    booking.credit_issued_paise -= left
    _audit(
        db,
        admin,
        "travel_credit.cancelled",
        booking.id,
        credit_id=str(credit.id),
        amount_paise=left,
        reason=reason,
    )
    await db.commit()
    row = (await db.execute(_credit_query().where(TravelCredit.id == credit_id))).one()
    return _to_response(row[0], customer_name=row[1], reference=row[2], today=today_ist())


async def list_credits(
    db: AsyncSession, *, limit: int = 100, offset: int = 0
) -> TravelCreditListResponse:
    today = today_ist()
    rows = (
        await db.execute(
            _credit_query().order_by(TravelCredit.created_at.desc()).limit(limit).offset(offset)
        )
    ).all()
    by_kind = {
        kind: int(total)
        for kind, total in (
            await db.execute(
                select(TravelCreditEntry.kind, func.sum(TravelCreditEntry.amount_paise)).group_by(
                    TravelCreditEntry.kind
                )
            )
        ).all()
    }
    expired = int(
        await db.scalar(
            select(func.coalesce(func.sum(TravelCreditEntry.amount_paise), 0))
            .join(TravelCredit, TravelCredit.id == TravelCreditEntry.credit_id)
            .where(TravelCredit.expires_on < today)
        )
        or 0
    )
    return TravelCreditListResponse(
        items=[
            _to_response(c, customer_name=name, reference=ref, today=today)
            for c, name, ref in rows
        ],
        total=int(await db.scalar(select(func.count(TravelCredit.id))) or 0),
        liability_paise=sum(by_kind.values()) - expired,
        issued_paise=by_kind.get("ISSUE", 0) + by_kind.get("CANCEL", 0),
        redeemed_paise=-(by_kind.get("REDEEM", 0) + by_kind.get("RESTORE", 0)),
        expired_paise=expired,
    )
