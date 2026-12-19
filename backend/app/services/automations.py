"""Internal staff automation rules, dry-run preview, and idempotent runner."""

import logging
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.core.exceptions import AppError, NotFoundError
from app.models import (
    AdminRole,
    AdminRoleSlug,
    AdminUser,
    AuditLog,
    AutomationAction,
    AutomationRule,
    AutomationRun,
    AutomationRunStatus,
    AutomationTrigger,
    Batch,
    BatchWaitlistEntry,
    Booking,
    BookingStatus,
    BookingStatusHistory,
    Customer,
    EnquiryLead,
    LeadStatus,
    Quotation,
    StaffTask,
    StaffTaskStatus,
    Trip,
)
from app.schemas.analytics_automation import (
    AutomationActionConfig,
    AutomationConditions,
    AutomationDryRunResponse,
    AutomationDryRunSubject,
    AutomationMetaResponse,
    AutomationRuleCreateRequest,
    AutomationRuleResponse,
    AutomationRuleUpdateRequest,
    AutomationRunResponse,
    validate_rule_semantics,
)
from app.services.cancellations import unpaid_cancellations
from app.services.departures import (
    get_operations_config,
    load_departure_bulk_data,
    readiness_for,
)
from app.services.notifications import load_muted_kinds, notify

logger = logging.getLogger(__name__)

MAX_ACTIONS_PER_PASS = 200
MAX_ATTEMPTS = 3
BASE_RETRY_MINUTES = 5

_OPEN_LEAD_STATUSES = (
    LeadStatus.NEW.value,
    LeadStatus.CONTACTED.value,
    LeadStatus.QUALIFIED.value,
    LeadStatus.QUOTED.value,
)
_BALANCE_DUE_STATUSES = (
    BookingStatus.CONFIRMED.value,
    BookingStatus.PARTIALLY_REFUNDED.value,
)
_CONFIRMED_STATUSES = (*_BALANCE_DUE_STATUSES, BookingStatus.COMPLETED.value)
_OPEN_BATCH_STATUSES = ("OPEN", "FULL")
_MATCH_PAGE_SIZE = 200
_MAX_CUSTOMER_TAGS = 10
_CUSTOMER_ROLES = frozenset(
    {AdminRoleSlug.SUPER_ADMIN.value, AdminRoleSlug.OPERATIONS_MANAGER.value}
)
_SUBJECT_TABS = {
    "lead": "leads", "booking": "bookings", "batch": "departures",
    "quotation": "quotations",
}

TRIGGER_METADATA: list[dict[str, Any]] = [
    {
        "value": AutomationTrigger.LEAD_STALE.value,
        "label": "Lead stale",
        "description": "Open lead with no update for at least the given number of hours.",
        "conditionField": "hours",
    },
    {
        "value": AutomationTrigger.FOLLOWUP_OVERDUE.value,
        "label": "Follow-up overdue",
        "description": "Open lead whose follow-up date (IST) has passed.",
        "conditionField": None,
    },
    {
        "value": AutomationTrigger.DEPARTURE_IN_DAYS.value,
        "label": "Departure in days",
        "description": "Open or full batch departing in exactly N days (IST).",
        "conditionField": "days",
    },
    {
        "value": AutomationTrigger.BALANCE_DUE_IN_DAYS.value,
        "label": "Balance due before departure",
        "description": "Confirmed booking with balance due departing in exactly N days (IST).",
        "conditionField": "days",
    },
    {
        "value": AutomationTrigger.BOOKING_CONFIRMED.value,
        "label": "Booking confirmed",
        "description": "Bookings confirmed after this rule was activated (never backfills).",
        "conditionField": None,
    },
    {
        "value": AutomationTrigger.WAITLIST_SEATS_FREE.value,
        "label": "Waitlist with free seats",
        "description": "Upcoming batch with free seats and un-notified waitlist entries.",
        "conditionField": None,
    },
    {
        "value": AutomationTrigger.QUOTATION_EXPIRING.value,
        "label": "Quotation expiring",
        "description": "Sent quotation that stops being valid within N days (IST).",
        "conditionField": "days",
    },
    {
        "value": AutomationTrigger.DEPARTURE_NOT_READY.value,
        "label": "Departure not ready",
        "description": "Departure within N days (IST) with a mandatory check still open.",
        "conditionField": "days",
    },
    {
        "value": AutomationTrigger.CANCELLATION_REFUND_DUE.value,
        "label": "Refund not sent",
        "description": "Cancellation with money still to return after the given number of hours.",
        "conditionField": "hours",
    },
]

ACTION_METADATA: list[dict[str, Any]] = [
    {
        "value": AutomationAction.CREATE_TASK.value,
        "label": "Create staff task",
        "description": "Creates an internal task in the Tasks tab.",
    },
    {
        "value": AutomationAction.NOTIFY_STAFF.value,
        "label": "Notify staff",
        "description": "Sends an in-app notification to a staff member or role.",
    },
    {
        "value": AutomationAction.ADD_CUSTOMER_TAG.value,
        "label": "Add customer tag",
        "description": "Adds a tag to the linked customer profile (skipped if none).",
    },
]


@dataclass
class MatchedSubject:
    subject_type: str
    subject_id: str
    label: str
    dedupe_key: str
    booking_id: uuid.UUID | None = None
    batch_id: uuid.UUID | None = None
    customer_id: uuid.UUID | None = None
    # Reference without personal details, safe for staff who may not see customer data.
    reference: str | None = None


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def _stamp(value: datetime) -> str:
    stamped = _as_utc(value)
    assert stamped is not None
    return stamped.strftime("%Y%m%dT%H%M%S")


async def _validate_assignee_if_set(db: AsyncSession, assignee_id: uuid.UUID | None) -> None:
    if assignee_id is None:
        return
    user = await db.get(AdminUser, assignee_id)
    if user is None or not user.is_active:
        raise NotFoundError("Assignee was not found or is suspended.")


async def _map_rules(db: AsyncSession, rules: list[AutomationRule]) -> list[AutomationRuleResponse]:
    creator_ids = {r.created_by for r in rules if r.created_by is not None}
    names: dict[uuid.UUID, str] = {}
    if creator_ids:
        rows = (
            await db.execute(
                select(AdminUser.id, AdminUser.full_name).where(AdminUser.id.in_(creator_ids))
            )
        ).all()
        names = {aid: name for aid, name in rows}

    return [
        AutomationRuleResponse(
            id=r.id,
            name=r.name,
            trigger=r.trigger,  # type: ignore[arg-type]
            conditions=AutomationConditions.model_validate(r.conditions or {}),
            action=r.action,  # type: ignore[arg-type]
            action_config=AutomationActionConfig.model_validate(r.action_config or {}),
            is_active=r.is_active,
            activated_at=r.activated_at,
            last_checked_at=r.last_checked_at,
            created_by=r.created_by,
            created_by_name=names.get(r.created_by) if r.created_by else None,
            created_at=r.created_at,
            updated_at=r.updated_at,
        )
        for r in rules
    ]


async def get_automation_meta(db: AsyncSession) -> AutomationMetaResponse:
    last_run_at = await db.scalar(select(func.max(AutomationRule.last_checked_at)))
    return AutomationMetaResponse(
        triggers=TRIGGER_METADATA,
        actions=ACTION_METADATA,
        last_run_at=last_run_at,
    )


async def list_automation_rules(db: AsyncSession) -> list[AutomationRuleResponse]:
    rules = list(
        (
            await db.execute(
                select(AutomationRule).order_by(
                    AutomationRule.is_active.desc(), AutomationRule.created_at.desc()
                )
            )
        )
        .scalars()
        .all()
    )
    return await _map_rules(db, rules)


async def create_automation_rule(
    db: AsyncSession,
    payload: AutomationRuleCreateRequest,
    *,
    admin: AdminUser,
) -> AutomationRuleResponse:
    await _validate_assignee_if_set(db, payload.action_config.assignee_admin_id)
    now = datetime.now(UTC)
    rule = AutomationRule(
        name=payload.name,
        trigger=payload.trigger,
        conditions=payload.conditions.model_dump(exclude_none=True),
        action=payload.action,
        action_config=payload.action_config.model_dump(mode="json", exclude_none=True),
        is_active=payload.is_active,
        activated_at=now if payload.is_active else None,
        created_by=admin.id,
    )
    db.add(rule)
    await db.flush()
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="automation.rule_created",
            resource_type="automation_rule",
            resource_id=str(rule.id),
            details={"trigger": rule.trigger, "action": rule.action, "is_active": rule.is_active},
        )
    )
    await db.commit()
    await db.refresh(rule)
    return (await _map_rules(db, [rule]))[0]


async def update_automation_rule(
    db: AsyncSession,
    rule_id: uuid.UUID,
    payload: AutomationRuleUpdateRequest,
    *,
    admin: AdminUser,
) -> AutomationRuleResponse:
    rule = (
        await db.execute(
            select(AutomationRule).where(AutomationRule.id == rule_id).with_for_update()
        )
    ).scalar_one_or_none()
    if rule is None:
        raise NotFoundError("Automation rule was not found.")

    fields = payload.model_fields_set
    new_trigger = payload.trigger if "trigger" in fields and payload.trigger else rule.trigger
    new_conditions = (
        payload.conditions
        if "conditions" in fields and payload.conditions is not None
        else AutomationConditions.model_validate(rule.conditions or {})
    )
    new_action = payload.action if "action" in fields and payload.action else rule.action
    new_action_config = (
        payload.action_config
        if "action_config" in fields and payload.action_config is not None
        else AutomationActionConfig.model_validate(rule.action_config or {})
    )

    try:
        validate_rule_semantics(new_trigger, new_conditions, new_action, new_action_config)
    except ValueError as exc:
        raise AppError(str(exc), status_code=422) from exc

    # A rule whose assignee was suspended later must still be possible to pause or rename.
    if "action_config" in fields or payload.is_active:
        await _validate_assignee_if_set(db, new_action_config.assignee_admin_id)

    trigger_changed = new_trigger != rule.trigger
    if "name" in fields and payload.name is not None:
        rule.name = payload.name
    rule.trigger = new_trigger
    rule.conditions = new_conditions.model_dump(exclude_none=True)
    rule.action = new_action
    rule.action_config = new_action_config.model_dump(mode="json", exclude_none=True)

    if "is_active" in fields and payload.is_active is not None:
        was_active = rule.is_active
        rule.is_active = payload.is_active
        if payload.is_active and not was_active:
            rule.activated_at = datetime.now(UTC)
    if trigger_changed and rule.is_active:
        # A new trigger starts from now, so it never acts on older confirmations.
        rule.activated_at = datetime.now(UTC)

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="automation.rule_updated",
            resource_type="automation_rule",
            resource_id=str(rule.id),
            details={"trigger": rule.trigger, "action": rule.action, "is_active": rule.is_active},
        )
    )
    await db.commit()
    await db.refresh(rule)
    return (await _map_rules(db, [rule]))[0]


async def delete_automation_rule(
    db: AsyncSession,
    rule_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> None:
    rule = await db.get(AutomationRule, rule_id)
    if rule is None:
        raise NotFoundError("Automation rule was not found.")
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="automation.rule_deleted",
            resource_type="automation_rule",
            resource_id=str(rule.id),
            details={"name": rule.name, "trigger": rule.trigger, "action": rule.action},
        )
    )
    await db.delete(rule)
    await db.commit()


async def list_automation_runs(
    db: AsyncSession,
    *,
    rule_id: uuid.UUID | None = None,
    status_filter: str | None = None,
    limit: int = 100,
) -> list[AutomationRunResponse]:
    clamped = max(1, min(limit, 200))
    stmt = (
        select(AutomationRun, AutomationRule.name)
        .join(AutomationRule, AutomationRule.id == AutomationRun.rule_id)
        .order_by(AutomationRun.created_at.desc())
        .limit(clamped)
    )
    if rule_id is not None:
        stmt = stmt.where(AutomationRun.rule_id == rule_id)
    if status_filter is not None:
        stmt = stmt.where(AutomationRun.status == status_filter)
    rows = (await db.execute(stmt)).all()
    return [
        AutomationRunResponse(
            id=run.id,
            rule_id=run.rule_id,
            rule_name=rule_name,
            subject_type=run.subject_type,
            subject_id=run.subject_id,
            dedupe_key=run.dedupe_key,
            status=run.status,  # type: ignore[arg-type]
            attempts=run.attempts,
            error_code=run.error_code,
            next_retry_at=run.next_retry_at,
            created_at=run.created_at,
        )
        for run, rule_name in rows
    ]


# --- Trigger matching ---


async def find_matching_subjects(
    db: AsyncSession,
    rule: AutomationRule,
    *,
    now: datetime | None = None,
    limit: int = 200,
    offset: int = 0,
) -> list[MatchedSubject]:
    """One ordered page of everything the rule matches now, including subjects already handled."""
    current = now or datetime.now(UTC)
    today = today_ist()
    conditions = rule.conditions or {}
    trigger = rule.trigger
    matches: list[MatchedSubject] = []

    if trigger == AutomationTrigger.LEAD_STALE.value:
        hours = int(conditions.get("hours") or 24)
        cutoff = current - timedelta(hours=hours)
        rows = (
            await db.execute(
                select(EnquiryLead)
                .where(
                    EnquiryLead.status.in_(_OPEN_LEAD_STATUSES),
                    EnquiryLead.updated_at <= cutoff,
                )
                .order_by(EnquiryLead.updated_at.asc(), EnquiryLead.id)
                .offset(offset)
                .limit(limit)
            )
        ).scalars().all()
        for lead in rows:
            matches.append(
                MatchedSubject(
                    subject_type="lead",
                    subject_id=str(lead.id),
                    label=f"Lead {lead.full_name} ({lead.status})",
                    # A lead that is worked on and then goes quiet again is a new occurrence.
                    dedupe_key=f"{rule.id}:lead_stale:{lead.id}:{_stamp(lead.updated_at)}"[:220],
                    customer_id=lead.customer_id,
                )
            )

    elif trigger == AutomationTrigger.FOLLOWUP_OVERDUE.value:
        rows = (
            await db.execute(
                select(EnquiryLead)
                .where(
                    EnquiryLead.status.in_(_OPEN_LEAD_STATUSES),
                    EnquiryLead.follow_up_on.is_not(None),
                    EnquiryLead.follow_up_on < today,
                )
                .order_by(EnquiryLead.follow_up_on.asc(), EnquiryLead.id)
                .offset(offset)
                .limit(limit)
            )
        ).scalars().all()
        for lead in rows:
            assert lead.follow_up_on is not None
            matches.append(
                MatchedSubject(
                    subject_type="lead",
                    subject_id=str(lead.id),
                    label=f"Lead {lead.full_name} due {lead.follow_up_on.isoformat()}",
                    dedupe_key=f"{rule.id}:lead:{lead.id}:{lead.follow_up_on.isoformat()}"[:220],
                    customer_id=lead.customer_id,
                )
            )

    elif trigger == AutomationTrigger.DEPARTURE_IN_DAYS.value:
        days = int(conditions.get("days") if conditions.get("days") is not None else 3)
        target_date = today + timedelta(days=days)
        rows = (
            await db.execute(
                select(Batch, Trip.title)
                .join(Trip, Trip.id == Batch.trip_id)
                .where(
                    Batch.start_date == target_date,
                    Batch.status.in_(_OPEN_BATCH_STATUSES),
                )
                .order_by(Batch.batch_code.asc(), Batch.id)
                .offset(offset)
                .limit(limit)
            )
        ).all()
        for batch, trip_title in rows:
            matches.append(
                MatchedSubject(
                    subject_type="batch",
                    subject_id=str(batch.id),
                    label=f"{trip_title} · {batch.batch_code} ({batch.start_date.isoformat()})",
                    reference=f"{trip_title} · {batch.batch_code}",
                    dedupe_key=f"{rule.id}:batch:{batch.id}:{days}"[:220],
                    batch_id=batch.id,
                )
            )

    elif trigger == AutomationTrigger.BALANCE_DUE_IN_DAYS.value:
        days = int(conditions.get("days") if conditions.get("days") is not None else 3)
        target_date = today + timedelta(days=days)
        rows = (
            await db.execute(
                select(Booking, Batch.batch_code)
                .join(Batch, Batch.id == Booking.batch_id)
                .where(
                    Batch.start_date == target_date,
                    Booking.status.in_(_BALANCE_DUE_STATUSES),
                    Booking.balance_due_inr > 0,
                )
                .order_by(Booking.created_at.asc(), Booking.id)
                .offset(offset)
                .limit(limit)
            )
        ).all()
        for booking, batch_code in rows:
            matches.append(
                MatchedSubject(
                    subject_type="booking",
                    subject_id=str(booking.id),
                    label=(
                        f"Booking {booking.public_reference}"
                        f" ({batch_code}, ₹{booking.balance_due_inr} due)"
                    ),
                    reference=booking.public_reference,
                    dedupe_key=f"{rule.id}:booking:{booking.id}:{days}"[:220],
                    booking_id=booking.id,
                    batch_id=booking.batch_id,
                    customer_id=booking.customer_id,
                )
            )

    elif trigger == AutomationTrigger.BOOKING_CONFIRMED.value:
        activated_at = _as_utc(rule.activated_at)
        if activated_at is None:
            return []
        rows = (
            await db.execute(
                select(BookingStatusHistory, Booking)
                .join(Booking, Booking.id == BookingStatusHistory.booking_id)
                .where(
                    BookingStatusHistory.to_status == BookingStatus.CONFIRMED.value,
                    BookingStatusHistory.created_at >= activated_at,
                    Booking.status.in_(_CONFIRMED_STATUSES),
                )
                .order_by(BookingStatusHistory.created_at.asc(), BookingStatusHistory.id)
                .offset(offset)
                .limit(limit)
            )
        ).all()
        for hist, booking in rows:
            matches.append(
                MatchedSubject(
                    subject_type="booking",
                    subject_id=str(booking.id),
                    label=f"Confirmed {booking.public_reference}",
                    reference=booking.public_reference,
                    dedupe_key=f"{rule.id}:booking_confirmed:{hist.id}"[:220],
                    booking_id=booking.id,
                    batch_id=booking.batch_id,
                    customer_id=booking.customer_id,
                )
            )

    elif trigger == AutomationTrigger.WAITLIST_SEATS_FREE.value:
        wl_subq = (
            select(
                BatchWaitlistEntry.batch_id.label("batch_id"),
                func.count(BatchWaitlistEntry.id).label("waiting_count"),
            )
            .where(BatchWaitlistEntry.notified_at.is_(None))
            .group_by(BatchWaitlistEntry.batch_id)
            .subquery()
        )
        rows = (
            await db.execute(
                select(Batch, Trip.title, wl_subq.c.waiting_count)
                .join(Trip, Trip.id == Batch.trip_id)
                .join(wl_subq, wl_subq.c.batch_id == Batch.id)
                .where(
                    Batch.start_date >= today,
                    Batch.status.in_(_OPEN_BATCH_STATUSES),
                    or_(
                        Batch.booking_closes_at.is_(None),
                        Batch.booking_closes_at > current,
                    ),
                    (Batch.booked_seats + Batch.reserved_seats + Batch.blocked_seats)
                    < Batch.total_seats,
                )
                .order_by(Batch.start_date.asc(), Batch.id)
                .offset(offset)
                .limit(limit)
            )
        ).all()
        for batch, trip_title, waiting_count in rows:
            matches.append(
                MatchedSubject(
                    subject_type="batch",
                    subject_id=str(batch.id),
                    label=(
                        f"{trip_title} · {batch.batch_code}"
                        f" ({waiting_count} waiting, {batch.seats_left} free)"
                    ),
                    reference=f"{trip_title} · {batch.batch_code}",
                    dedupe_key=f"{rule.id}:waitlist_batch:{batch.id}:{today.isoformat()}"[:220],
                    batch_id=batch.id,
                )
            )

    elif trigger == AutomationTrigger.QUOTATION_EXPIRING.value:
        days = int(conditions.get("days") or 0)
        quotes = (
            await db.scalars(
                select(Quotation)
                .where(
                    Quotation.status == "SENT",
                    Quotation.valid_until >= today,
                    Quotation.valid_until <= today + timedelta(days=days),
                )
                .order_by(Quotation.valid_until, Quotation.id)
                .offset(offset)
                .limit(limit)
            )
        ).all()
        for quote in quotes:
            until = quote.valid_until.isoformat()
            matches.append(
                MatchedSubject(
                    subject_type="quotation",
                    subject_id=str(quote.id),
                    label=f"Quotation {quote.reference} valid until {until}",
                    reference=quote.reference,
                    # A quotation given a new date may be flagged once more.
                    dedupe_key=f"{rule.id}:quotation:{quote.id}:{until}"[:220],
                    customer_id=quote.customer_id,
                )
            )

    elif trigger == AutomationTrigger.DEPARTURE_NOT_READY.value:
        # Readiness is worked out in code, so the page is cut after checking, not in SQL.
        days = int(conditions.get("days") or 0)
        pairs = [
            (batch, trip)
            for batch, trip in (
                await db.execute(
                    select(Batch, Trip)
                    .join(Trip, Trip.id == Batch.trip_id)
                    .where(
                        Batch.start_date >= today,
                        Batch.start_date <= today + timedelta(days=days),
                        Batch.status.in_(_OPEN_BATCH_STATUSES),
                    )
                    .order_by(Batch.start_date, Batch.id)
                )
            ).all()
        ]
        config = await get_operations_config(db)
        bulk = await load_departure_bulk_data(db, [batch for batch, _ in pairs])
        for batch, trip in pairs:
            still_open = [
                c for c in readiness_for(batch, trip, bulk, config).checks
                if c.mandatory and not c.done
            ]
            if not still_open:
                continue
            matches.append(
                MatchedSubject(
                    subject_type="batch",
                    subject_id=str(batch.id),
                    label=(
                        f"{trip.title} · {batch.batch_code} ({batch.start_date.isoformat()}):"
                        f" {len(still_open)} open"
                    ),
                    reference=f"{trip.title} · {batch.batch_code}",
                    dedupe_key=(
                        f"{rule.id}:not_ready:{batch.id}:{batch.start_date.isoformat()}"[:220]
                    ),
                    batch_id=batch.id,
                )
            )
        matches = matches[offset : offset + limit]

    elif trigger == AutomationTrigger.CANCELLATION_REFUND_DUE.value:
        cutoff = current - timedelta(hours=int(conditions.get("hours") or 24))
        for cancellation, booking, due_paise in await unpaid_cancellations(db):
            made = _as_utc(cancellation.created_at)
            if made is None or made > cutoff:
                continue
            matches.append(
                MatchedSubject(
                    subject_type="booking",
                    subject_id=str(booking.id),
                    label=f"{booking.public_reference}: ₹{due_paise / 100:,.0f} to return",
                    reference=booking.public_reference,
                    dedupe_key=f"{rule.id}:refund_due:{cancellation.id}"[:220],
                    booking_id=booking.id,
                    batch_id=booking.batch_id,
                    customer_id=booking.customer_id,
                )
            )
        matches = matches[offset : offset + limit]

    return matches


async def find_new_subjects(
    db: AsyncSession,
    rule: AutomationRule,
    *,
    now: datetime | None = None,
    limit: int = 200,
) -> list[MatchedSubject]:
    """Matches this rule has not acted on yet.

    Pages past handled subjects, so a long history can never hide newer matches.
    """
    fresh: list[MatchedSubject] = []
    offset = 0
    while len(fresh) < limit:
        page = await find_matching_subjects(
            db, rule, now=now, limit=_MATCH_PAGE_SIZE, offset=offset
        )
        if not page:
            break
        handled = set(
            (
                await db.execute(
                    select(AutomationRun.dedupe_key).where(
                        AutomationRun.dedupe_key.in_([m.dedupe_key for m in page])
                    )
                )
            )
            .scalars()
            .all()
        )
        fresh.extend(m for m in page if m.dedupe_key not in handled)
        if len(page) < _MATCH_PAGE_SIZE:
            break
        offset += _MATCH_PAGE_SIZE
    return fresh[:limit]


async def dry_run_automation_rule(
    db: AsyncSession,
    rule_id: uuid.UUID,
) -> AutomationDryRunResponse:
    """Preview what the next pass would act on. Performs zero DB writes."""
    rule = await db.get(AutomationRule, rule_id)
    if rule is None:
        raise NotFoundError("Automation rule was not found.")
    if not rule.is_active and rule.trigger == AutomationTrigger.BOOKING_CONFIRMED.value:
        # A paused rule only starts counting confirmations when it is switched on.
        matches: list[MatchedSubject] = []
    else:
        matches = await find_new_subjects(db, rule, limit=200)
    return AutomationDryRunResponse(
        rule_id=rule.id,
        count=len(matches),
        subjects=[
            AutomationDryRunSubject(
                subject_type=m.subject_type,
                subject_id=m.subject_id,
                label=m.label,
                dedupe_key=m.dedupe_key,
            )
            for m in matches
        ],
    )


# --- Action execution (strictly limited to 3 safe internal actions) ---


async def _can_open_subject(
    db: AsyncSession, subject: MatchedSubject, admin_id: uuid.UUID, role: str
) -> bool:
    """Whether this person may see the subject in the dashboard (mirrors the API guards)."""
    if role in _CUSTOMER_ROLES:
        return True
    if subject.subject_type in {"lead", "quotation"}:
        return False
    if role == AdminRoleSlug.FINANCE_MANAGER.value:
        return True
    if role == AdminRoleSlug.TREK_LEADER.value and subject.batch_id is not None:
        coordinator = await db.scalar(
            select(Batch.coordinator_admin_id).where(Batch.id == subject.batch_id)
        )
        return coordinator == admin_id
    return False


async def _active_staff(
    db: AsyncSession, *, admin_id: uuid.UUID | None = None, role: str | None = None
) -> list[tuple[uuid.UUID, str]]:
    stmt = (
        select(AdminUser.id, AdminRole.slug)
        .join(AdminRole, AdminUser.role_id == AdminRole.id)
        .where(AdminUser.is_active.is_(True))
    )
    if admin_id is not None:
        stmt = stmt.where(AdminUser.id == admin_id)
    if role is not None:
        stmt = stmt.where(AdminRole.slug == role)
    return [(uid, str(slug)) for uid, slug in (await db.execute(stmt)).all()]


async def _execute_action(
    db: AsyncSession,
    rule: AutomationRule,
    subject: MatchedSubject,
) -> str:
    """Execute one rule action inside the caller's savepoint. Returns DONE or SKIPPED."""
    cfg = rule.action_config or {}
    action = rule.action
    assignee_raw = cfg.get("assignee_admin_id")
    assignee = uuid.UUID(str(assignee_raw)) if assignee_raw else None

    if action == AutomationAction.CREATE_TASK.value:
        # A suspended assignee would hide the task, so it goes to the shared list instead.
        owner = (await _active_staff(db, admin_id=assignee)) if assignee else []
        subject_line = subject.label
        if owner and not await _can_open_subject(db, subject, *owner[0]):
            subject_line = subject.reference or "Ask operations for the lead"
        details_base = str(cfg.get("details") or "").strip()
        db.add(
            StaffTask(
                title=str(cfg.get("title") or rule.name)[:160],
                details=f"{details_base}\n\nSubject: {subject_line}\nCreated by automation:"
                f" {rule.name}".strip()[:4000],
                status=StaffTaskStatus.OPEN.value,
                priority=str(cfg.get("priority") or "MEDIUM"),
                assignee_admin_id=owner[0][0] if owner else None,
                batch_id=subject.batch_id,
                booking_id=subject.booking_id,
            )
        )
        await db.flush()
        return AutomationRunStatus.DONE.value

    if action == AutomationAction.NOTIFY_STAFF.value:
        recipients: dict[uuid.UUID, str] = {}
        if assignee:
            recipients.update(await _active_staff(db, admin_id=assignee))
        target_role = cfg.get("target_role")
        if target_role:
            for uid, slug in await _active_staff(db, role=str(target_role)):
                # A trek leader is only told about departures they lead.
                if slug != AdminRoleSlug.TREK_LEADER.value or await _can_open_subject(
                    db, subject, uid, slug
                ):
                    recipients[uid] = slug
        if not recipients:
            return AutomationRunStatus.SKIPPED.value
        muted_by_admin = await load_muted_kinds(db, recipients.keys())
        title = str(cfg.get("title") or rule.name)
        for uid, slug in recipients.items():
            can_open = await _can_open_subject(db, subject, uid, slug)
            # Names stay out of notifications: only a reference the person may look up.
            text = f"{title}: {subject.reference}" if can_open and subject.reference else title
            notify(
                db,
                uid,
                "automation.alert",
                text,
                _SUBJECT_TABS[subject.subject_type] if can_open else "tasks",
                batch_id=subject.batch_id if can_open else None,
                muted_by_admin=muted_by_admin,
            )
        await db.flush()
        return AutomationRunStatus.DONE.value

    if action == AutomationAction.ADD_CUSTOMER_TAG.value:
        tag = str(cfg.get("tag") or "").strip()[:24]
        if not tag or subject.customer_id is None:
            return AutomationRunStatus.SKIPPED.value
        customer = (
            await db.execute(
                select(Customer).where(Customer.id == subject.customer_id).with_for_update()
            )
        ).scalar_one_or_none()
        if customer is None:
            return AutomationRunStatus.SKIPPED.value
        existing = customer.normalized_tags()
        if len(existing) >= _MAX_CUSTOMER_TAGS or any(
            t.casefold() == tag.casefold() for t in existing
        ):
            return AutomationRunStatus.SKIPPED.value
        customer.tags = [*existing, tag]
        await db.flush()
        return AutomationRunStatus.DONE.value

    raise ValueError(f"Unsupported automation action: {action}")


async def _rebuild_subject_for_retry(
    db: AsyncSession, rule: AutomationRule, run: AutomationRun
) -> MatchedSubject | None:
    """Reload a failed run's subject; None when the rule no longer applies to it."""
    try:
        subject_id = uuid.UUID(run.subject_id)
    except ValueError:
        return None
    if run.subject_type == "lead":
        lead = await db.get(EnquiryLead, subject_id, populate_existing=True)
        if lead is None or lead.status not in _OPEN_LEAD_STATUSES:
            return None
        return MatchedSubject(
            subject_type="lead",
            subject_id=str(lead.id),
            label=f"Lead {lead.full_name} ({lead.status})",
            dedupe_key=run.dedupe_key,
            customer_id=lead.customer_id,
        )
    if run.subject_type == "booking":
        booking = await db.get(Booking, subject_id, populate_existing=True)
        if booking is None:
            return None
        if rule.trigger == AutomationTrigger.CANCELLATION_REFUND_DUE.value:
            if not await unpaid_cancellations(db, booking_id=booking.id):
                return None
        elif booking.status not in _CONFIRMED_STATUSES:
            return None
        if (
            rule.trigger == AutomationTrigger.BALANCE_DUE_IN_DAYS.value
            and booking.balance_due_inr <= 0
        ):
            return None
        return MatchedSubject(
            subject_type="booking",
            subject_id=str(booking.id),
            label=f"Booking {booking.public_reference}",
            dedupe_key=run.dedupe_key,
            booking_id=booking.id,
            batch_id=booking.batch_id,
            customer_id=booking.customer_id,
            reference=booking.public_reference,
        )
    if run.subject_type == "quotation":
        quote = await db.get(Quotation, subject_id, populate_existing=True)
        if quote is None or quote.status != "SENT" or quote.valid_until < today_ist():
            return None
        return MatchedSubject(
            subject_type="quotation",
            subject_id=str(quote.id),
            label=f"Quotation {quote.reference}",
            dedupe_key=run.dedupe_key,
            customer_id=quote.customer_id,
            reference=quote.reference,
        )
    if run.subject_type == "batch":
        batch = await db.get(Batch, subject_id, populate_existing=True)
        if batch is None or batch.status not in _OPEN_BATCH_STATUSES:
            return None
        return MatchedSubject(
            subject_type="batch",
            subject_id=str(batch.id),
            label=f"Batch {batch.batch_code}",
            dedupe_key=run.dedupe_key,
            batch_id=batch.id,
            reference=batch.batch_code,
        )
    return None


def _retry_backoff(attempts: int, now: datetime) -> datetime | None:
    if attempts >= MAX_ATTEMPTS:
        return None
    minutes = BASE_RETRY_MINUTES * (2 ** (attempts - 1))
    return now + timedelta(minutes=minutes)


async def run_automations_pass(
    db: AsyncSession,
    *,
    now: datetime | None = None,
    max_actions: int = MAX_ACTIONS_PER_PASS,
    action_executor: Any | None = None,
) -> dict[str, int]:
    """Execute one idempotent automation pass across active rules and due retries."""
    current = now or datetime.now(UTC)
    executor = action_executor or _execute_action
    stats = {"done": 0, "skipped": 0, "failed": 0, "claimed": 0}

    def _due(stmt: Any) -> Any:
        return (
            stmt.join(AutomationRule, AutomationRule.id == AutomationRun.rule_id)
            .where(
                AutomationRule.is_active.is_(True),
                AutomationRun.status == AutomationRunStatus.FAILED.value,
                AutomationRun.attempts < MAX_ATTEMPTS,
                AutomationRun.next_retry_at.is_not(None),
                AutomationRun.next_retry_at <= current,
            )
        )

    def _failed(run: AutomationRun, exc: Exception) -> None:
        run.status = AutomationRunStatus.FAILED.value
        run.error_code = type(exc).__name__[:100]
        run.next_retry_at = _retry_backoff(run.attempts, current)
        stats["failed"] += 1

    def _finished(run: AutomationRun, outcome: str) -> None:
        run.status = outcome
        run.error_code = None
        run.next_retry_at = None
        stats["done" if outcome == AutomationRunStatus.DONE.value else "skipped"] += 1

    # 1. Retry due FAILED runs first (up to MAX_ATTEMPTS with exponential backoff)
    due_ids = list(
        (
            await db.execute(
                _due(select(AutomationRun.id))
                .order_by(AutomationRun.next_retry_at.asc())
                .limit(max_actions)
            )
        )
        .scalars()
        .all()
    )
    actions_taken = 0
    for run_id in due_ids:
        # Lock and re-check one run at a time: each commit releases the locks, and another
        # worker may already have handled this run.
        run = (
            await db.execute(
                _due(select(AutomationRun))
                .where(AutomationRun.id == run_id)
                .with_for_update(of=AutomationRun, skip_locked=True)
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        rule = await db.get(AutomationRule, run.rule_id) if run is not None else None
        if run is None or rule is None:
            await db.commit()
            continue
        run.attempts += 1
        actions_taken += 1
        try:
            async with db.begin_nested():
                subject = await _rebuild_subject_for_retry(db, rule, run)
                outcome = (
                    AutomationRunStatus.SKIPPED.value
                    if subject is None
                    else await executor(db, rule, subject)
                )
            _finished(run, outcome)
        except Exception as exc:
            logger.exception("Automation retry failed for run %s", run_id)
            _failed(run, exc)
        await db.commit()

    # 2. Evaluate active rules
    rule_ids = list(
        (
            await db.execute(
                select(AutomationRule.id)
                .where(AutomationRule.is_active.is_(True))
                .order_by(AutomationRule.created_at.asc(), AutomationRule.id)
            )
        )
        .scalars()
        .all()
    )
    for rule_id in rule_ids:
        if actions_taken >= max_actions:
            break
        rule = await db.get(AutomationRule, rule_id, populate_existing=True)
        if rule is None or not rule.is_active:
            continue
        try:
            async with db.begin_nested():
                subjects = await find_new_subjects(
                    db, rule, now=current, limit=max_actions - actions_taken
                )
        except Exception:
            # One broken rule must not stop the others.
            logger.exception("Automation rule %s could not be evaluated", rule_id)
            stats["failed"] += 1
            continue

        for subject in subjects:
            # Claiming inserts the unique dedupe_key in the same transaction as the action.
            run = AutomationRun(
                rule_id=rule_id,
                subject_type=subject.subject_type,
                subject_id=subject.subject_id,
                dedupe_key=subject.dedupe_key,
                status=AutomationRunStatus.SKIPPED.value,
                attempts=1,
            )
            try:
                async with db.begin_nested():
                    db.add(run)
                    await db.flush()
            except IntegrityError:
                # Claimed by another worker, or the rule was deleted meanwhile.
                continue

            stats["claimed"] += 1
            actions_taken += 1
            try:
                async with db.begin_nested():
                    outcome = await executor(db, rule, subject)
                _finished(run, outcome)
            except Exception as exc:
                logger.exception(
                    "Automation rule %s failed for %s:%s",
                    rule_id,
                    subject.subject_type,
                    subject.subject_id,
                )
                _failed(run, exc)
            await db.commit()

        await db.execute(
            update(AutomationRule)
            .where(AutomationRule.id == rule_id)
            .values(last_checked_at=current, updated_at=AutomationRule.updated_at)
            .execution_options(synchronize_session=False)
        )
        await db.commit()

    return stats
