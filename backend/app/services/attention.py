"""Live role-scoped operational attention feed computed from departures and queues."""

from datetime import UTC, date, datetime, timedelta

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.core.permissions import has_capability
from app.models import (
    AdminRoleSlug,
    AdminUser,
    Batch,
    BatchWaitlistEntry,
    Booking,
    BookingStatus,
    ChangeRequest,
    ChangeRequestStatus,
    EnquiryLead,
    FinanceApprovalStatus,
    FinanceEntry,
    IncidentReport,
    IncidentStatus,
    LeadStatus,
    Refund,
    Review,
    SiteSettings,
    StaffCapability,
    StaffTimeOff,
    Trip,
    TripQuestion,
    VendorBill,
    VendorPayment,
)
from app.schemas.departures import AttentionItem
from app.services.batch_access import is_batch_scoped
from app.services.cancellations import count_unpaid_cancellations
from app.services.departures import (
    booking_details_missing,
    effective_min_seats,
    evaluate_readiness,
    get_operations_config,
    load_departure_bulk_data,
    ticks_for_evaluation,
)

_SEVERITY_RANK = {"critical": 0, "high": 1, "medium": 2, "info": 3}


def _when_phrase(days: int) -> str:
    if days < 0:
        return "is underway"
    if days == 0:
        return "leaves today"
    if days == 1:
        return "leaves tomorrow"
    return f"leaves in {days} days"


async def get_attention_items(db: AsyncSession, *, admin: AdminUser) -> list[AttentionItem]:
    """Compute live attention items filtered by the authenticated admin's role and scope."""
    role = admin.role.slug
    is_super = role == AdminRoleSlug.SUPER_ADMIN.value
    is_ops = is_super or role == AdminRoleSlug.OPERATIONS_MANAGER.value
    is_finance = is_super or role == AdminRoleSlug.FINANCE_MANAGER.value
    is_leader = role == AdminRoleSlug.TREK_LEADER.value
    is_content = is_super or role == AdminRoleSlug.CONTENT_MANAGER.value
    can_refund = has_capability(
        admin, StaffCapability.ISSUE_REFUNDS, {AdminRoleSlug.FINANCE_MANAGER}
    )

    today = today_ist()
    config = await get_operations_config(db)
    sortable: list[tuple[int, date, str, AttentionItem]] = []

    def _add(sort_date: date, item: AttentionItem) -> None:
        sortable.append((_SEVERITY_RANK[item.severity], sort_date, item.key, item))

    if is_ops or is_finance or is_leader:
        max_window = max(
            config.leader_alert_days,
            config.readiness_alert_days,
            config.balance_alert_days,
            config.details_alert_days,
            config.min_seats_alert_days,
        )
        stmt = (
            select(Batch, Trip)
            .join(Trip, Trip.id == Batch.trip_id)
            .where(
                Batch.end_date >= today,
                Batch.status != "CANCELLED",
                Batch.start_date <= today + timedelta(days=max_window),
            )
            .order_by(Batch.start_date.asc(), Batch.batch_code.asc())
        )
        if is_batch_scoped(admin):
            stmt = stmt.where(Batch.coordinator_admin_id == admin.id)
        pairs = list((await db.execute(stmt)).all())
        bulk = await load_departure_bulk_data(db, [batch for batch, _ in pairs])

        for batch, trip in pairs:
            days = (batch.start_date - today).days
            when = _when_phrase(days)
            prefix = f"{trip.title} · {batch.batch_code}"
            operations = bulk.operations_by_batch.get(batch.id)
            active_bookings = bulk.bookings_by_batch.get(batch.id, [])
            active_seats = sum(b.seat_count for b in active_bookings)
            ticks_map = ticks_for_evaluation(
                bulk.ticks_by_batch.get(batch.id, {}), bulk.admins_by_id
            )
            readiness = evaluate_readiness(
                batch=batch,
                requires_permit=trip.requires_permit,
                operations=operations,
                config=config,
                active_bookings=active_bookings,
                ticks=ticks_map,
            )

            if (
                is_ops
                and days <= config.leader_alert_days
                and batch.coordinator_admin_id is None
                and (active_seats > 0 or batch.booked_seats > 0)
            ):
                _add(
                    batch.start_date,
                    AttentionItem(
                        key="leader_missing",
                        severity="critical",
                        title=f"{prefix} {when} without a trek leader",
                        count=1,
                        tab="departures",
                        batch_id=batch.id,
                    ),
                )

            if (is_ops or is_leader) and days <= config.readiness_alert_days:
                open_mandatory = [
                    c
                    for c in readiness.checks
                    if c.mandatory and not c.done and c.key != "leader_missing"
                ]
                if open_mandatory:
                    n = len(open_mandatory)
                    label = "check" if n == 1 else "checks"
                    _add(
                        batch.start_date,
                        AttentionItem(
                            key="departure_blocked",
                            severity="high",
                            title=f"{prefix} {when} with {n} mandatory {label} open",
                            count=n,
                            tab="departures",
                            batch_id=batch.id,
                        ),
                    )

            if (is_ops or is_finance or is_leader) and days <= config.balance_alert_days:
                balance_due_total = sum(b.balance_due_inr for b in active_bookings)
                due_count = sum(1 for b in active_bookings if b.balance_due_inr > 0)
                if balance_due_total > 0:
                    _add(
                        batch.start_date,
                        AttentionItem(
                            key="balance_due",
                            severity="high",
                            title=f"{prefix} has ₹{balance_due_total:,} balance due ({when})",
                            count=due_count,
                            tab="departures",
                            batch_id=batch.id,
                        ),
                    )

            if (is_ops or is_leader) and days <= config.details_alert_days and active_bookings:
                missing_details = sum(booking_details_missing(b) for b in active_bookings)
                if missing_details > 0:
                    noun = "traveller" if missing_details == 1 else "travellers"
                    _add(
                        batch.start_date,
                        AttentionItem(
                            key="details_missing",
                            severity="high",
                            title=(
                                f"{prefix} is missing details for {missing_details} {noun}"
                                f" ({when})"
                            ),
                            count=missing_details,
                            tab="departures",
                            batch_id=batch.id,
                        ),
                    )

            if (
                (is_ops or is_leader)
                and days <= config.details_alert_days
                and trip.requires_permit
                and active_bookings
            ):
                missing_permits = sum(1 for b in active_bookings if not b.forest_permit_taken)
                if missing_permits > 0:
                    noun = "permit" if missing_permits == 1 else "permits"
                    _add(
                        batch.start_date,
                        AttentionItem(
                            key="permits_pending",
                            severity="high",
                            title=f"{prefix} has {missing_permits} forest {noun} pending ({when})",
                            count=missing_permits,
                            tab="departures",
                            batch_id=batch.id,
                        ),
                    )

            if is_ops and days <= config.min_seats_alert_days:
                min_seats = effective_min_seats(operations, config)
                if min_seats is not None and active_seats < min_seats:
                    shortfall = min_seats - active_seats
                    _add(
                        batch.start_date,
                        AttentionItem(
                            key="below_min_seats",
                            severity="medium",
                            title=f"{prefix} has {active_seats} of {min_seats} min seats ({when})",
                            count=shortfall,
                            tab="departures",
                            batch_id=batch.id,
                        ),
                    )

        if is_ops or is_leader:
            leave_stmt = (
                select(
                    Batch.id,
                    Batch.batch_code,
                    Batch.start_date,
                    Trip.title,
                    AdminUser.full_name,
                )
                .join(Trip, Trip.id == Batch.trip_id)
                .join(AdminUser, AdminUser.id == Batch.coordinator_admin_id)
                .join(
                    StaffTimeOff,
                    (StaffTimeOff.admin_user_id == Batch.coordinator_admin_id)
                    & (StaffTimeOff.start_date <= Batch.end_date)
                    & (StaffTimeOff.end_date >= Batch.start_date),
                )
                .where(
                    Batch.status != "CANCELLED",
                    Batch.end_date >= today,
                    Batch.start_date <= today + timedelta(days=7),
                )
                .order_by(Batch.start_date.asc(), Batch.batch_code.asc())
            )
            if is_batch_scoped(admin):
                leave_stmt = leave_stmt.where(Batch.coordinator_admin_id == admin.id)
            seen_leave_batches: set[object] = set()
            for b_id, b_code, b_start, t_title, coord_name in (await db.execute(leave_stmt)).all():
                if b_id in seen_leave_batches:
                    continue
                seen_leave_batches.add(b_id)
                when = _when_phrase((b_start - today).days)
                _add(
                    b_start,
                    AttentionItem(
                        key="coordinator_on_leave",
                        severity="high",
                        title=f"{t_title} · {b_code} ({when}): {coord_name} has time off marked",
                        count=1,
                        tab="departures",
                        batch_id=b_id,
                    ),
                )

    if is_ops or is_leader:
        incident_stmt = (
            select(
                IncidentReport.batch_id,
                IncidentReport.severity,
                Batch.batch_code,
                Batch.start_date,
                Trip.title,
            )
            .join(Batch, Batch.id == IncidentReport.batch_id)
            .join(Trip, Trip.id == Batch.trip_id)
            .where(IncidentReport.status == IncidentStatus.OPEN.value)
        )
        if is_batch_scoped(admin):
            incident_stmt = incident_stmt.where(Batch.coordinator_admin_id == admin.id)
        open_incidents = list((await db.execute(incident_stmt)).all())
        by_batch: dict[object, list[tuple[str, str, date, str]]] = {}
        for b_id, severity, batch_code, start_date, trip_title in open_incidents:
            by_batch.setdefault(b_id, []).append((severity, batch_code, start_date, trip_title))
        for b_id, items in by_batch.items():
            has_urgent = any(sev in {"HIGH", "CRITICAL"} for sev, _, _, _ in items)
            _, batch_code, start_date, trip_title = items[0]
            count = len(items)
            noun = "incident" if count == 1 else "incidents"
            _add(
                start_date,
                AttentionItem(
                    key="incident_open",
                    severity="critical" if has_urgent else "medium",
                    title=f"{trip_title} · {batch_code} has {count} open {noun}",
                    count=count,
                    tab="departures",
                    batch_id=b_id,  # type: ignore[arg-type]
                ),
            )

    if can_refund:
        refunds_count = int(
            await db.scalar(
                select(func.count(Booking.id)).where(
                    or_(
                        Booking.status == BookingStatus.REFUND_PENDING.value,
                        # A part refund leaves the booking confirmed while it is pending.
                        Booking.refunds.any(Refund.status == "PENDING"),
                    )
                )
            )
            or 0
        )
        if refunds_count > 0:
            noun = "booking" if refunds_count == 1 else "bookings"
            _add(
                date.max,
                AttentionItem(
                    key="refunds_pending",
                    severity="high",
                    title=f"{refunds_count} {noun} waiting for refund",
                    count=refunds_count,
                    tab="bookings",
                ),
            )
        unpaid = await count_unpaid_cancellations(db)
        if unpaid > 0:
            noun = "cancellation" if unpaid == 1 else "cancellations"
            _add(
                date.max,
                AttentionItem(
                    key="cancellation_refunds_due",
                    severity="high",
                    title=f"{unpaid} {noun} with money to return",
                    count=unpaid,
                    tab="bookings",
                ),
            )

    if is_finance:
        pending_approvals = int(
            await db.scalar(
                select(func.count(FinanceEntry.id)).where(
                    FinanceEntry.approval_status == FinanceApprovalStatus.PENDING.value
                )
            )
            or 0
        )
        if pending_approvals > 0:
            noun = "expense" if pending_approvals == 1 else "expenses"
            _add(
                date.max,
                AttentionItem(
                    key="approvals_pending",
                    severity="medium",
                    title=f"{pending_approvals} {noun} awaiting approval",
                    count=pending_approvals,
                    tab="money",
                ),
            )

        paid_sub = (
            select(
                VendorPayment.bill_id.label("bill_id"),
                func.sum(VendorPayment.amount_paise).label("paid_paise"),
            )
            .where(VendorPayment.voided_at.is_(None))
            .group_by(VendorPayment.bill_id)
            .subquery()
        )
        due_rows = (
            await db.execute(
                select(VendorBill.due_date)
                .outerjoin(paid_sub, paid_sub.c.bill_id == VendorBill.id)
                .where(
                    VendorBill.cancelled_at.is_(None),
                    VendorBill.due_date.is_not(None),
                    VendorBill.due_date <= today + timedelta(days=7),
                    (VendorBill.amount_paise - func.coalesce(paid_sub.c.paid_paise, 0)) > 0,
                )
            )
        ).scalars().all()
        if due_rows:
            has_overdue = any(d < today for d in due_rows if d is not None)
            earliest = min(d for d in due_rows if d is not None)
            n = len(due_rows)
            noun = "bill" if n == 1 else "bills"
            _add(
                earliest,
                AttentionItem(
                    key="vendor_bills_due",
                    severity="high" if has_overdue else "medium",
                    title=(
                        f"{n} vendor {noun} overdue or due soon"
                        if has_overdue
                        else f"{n} vendor {noun} due within 7 days"
                    ),
                    count=n,
                    tab="money",
                ),
            )

    if is_ops:
        cutoff = datetime.now(UTC) - timedelta(hours=config.lead_stale_hours)
        leads_count = int(
            await db.scalar(
                select(func.count(EnquiryLead.id)).where(
                    EnquiryLead.status == LeadStatus.NEW.value,
                    EnquiryLead.created_at <= cutoff,
                )
            )
            or 0
        )
        if leads_count > 0:
            noun = "lead" if leads_count == 1 else "leads"
            _add(
                date.max,
                AttentionItem(
                    key="leads_waiting",
                    severity="medium",
                    title=f"{leads_count} new {noun} waiting over {config.lead_stale_hours}h",
                    count=leads_count,
                    tab="leads",
                ),
            )

        open_statuses = (
            LeadStatus.NEW.value,
            LeadStatus.CONTACTED.value,
            LeadStatus.QUALIFIED.value,
            LeadStatus.QUOTED.value,
        )
        followups_count = int(
            await db.scalar(
                select(func.count(EnquiryLead.id)).where(
                    EnquiryLead.status.in_(open_statuses),
                    EnquiryLead.follow_up_on.is_not(None),
                    EnquiryLead.follow_up_on <= today,
                )
            )
            or 0
        )
        if followups_count > 0:
            noun = "follow-up" if followups_count == 1 else "follow-ups"
            _add(
                date.max,
                AttentionItem(
                    key="followups_due",
                    severity="medium",
                    title=f"{followups_count} lead {noun} due",
                    count=followups_count,
                    tab="leads",
                ),
            )

        now_utc = datetime.now(UTC)
        waitlist_count = int(
            await db.scalar(
                select(func.count(BatchWaitlistEntry.id))
                .join(Batch, Batch.id == BatchWaitlistEntry.batch_id)
                .where(
                    Batch.end_date >= today,
                    Batch.status == "OPEN",
                    or_(
                        Batch.booking_closes_at.is_(None),
                        Batch.booking_closes_at > now_utc,
                    ),
                    (
                        Batch.total_seats
                        - Batch.booked_seats
                        - Batch.reserved_seats
                        - Batch.blocked_seats
                    )
                    > 0,
                )
            )
            or 0
        )
        if waitlist_count > 0:
            noun = "traveller" if waitlist_count == 1 else "travellers"
            _add(
                date.max,
                AttentionItem(
                    key="waitlist_ready",
                    severity="medium",
                    title=f"{waitlist_count} waitlisted {noun} on open batches with seats",
                    count=waitlist_count,
                    tab="waitlist",
                ),
            )

        online_enabled = await db.scalar(
            select(SiteSettings.online_booking_enabled).order_by(SiteSettings.id.asc()).limit(1)
        )
        if online_enabled is False:
            _add(
                date.max,
                AttentionItem(
                    key="online_booking_paused",
                    severity="info",
                    title="Online booking is currently paused",
                    count=1,
                    tab="bookings",
                ),
            )

        change_requests_count = int(
            await db.scalar(
                select(func.count(ChangeRequest.id)).where(
                    ChangeRequest.status == ChangeRequestStatus.OPEN.value
                )
            )
            or 0
        )
        if change_requests_count > 0:
            noun = "request" if change_requests_count == 1 else "requests"
            _add(
                date.max,
                AttentionItem(
                    key="change_requests",
                    severity="high",
                    title=f"{change_requests_count} open customer change {noun}",
                    count=change_requests_count,
                    tab="bookings",
                ),
            )

    if is_content:
        reviews_count = int(
            await db.scalar(
                select(func.count(Review.id)).where(
                    Review.source == "CUSTOMER",
                    Review.approved_at.is_(None),
                )
            )
            or 0
        )
        if reviews_count > 0:
            noun = "review" if reviews_count == 1 else "reviews"
            _add(
                date.max,
                AttentionItem(
                    key="reviews_pending",
                    severity="info",
                    title=f"{reviews_count} customer {noun} awaiting approval",
                    count=reviews_count,
                    tab="reviews",
                ),
            )

    if is_content or is_ops:
        questions_count = int(
            await db.scalar(
                select(func.count(TripQuestion.id)).where(
                    TripQuestion.status == "PENDING",
                    or_(TripQuestion.answer_text.is_(None), TripQuestion.answer_text == ""),
                )
            )
            or 0
        )
        if questions_count > 0:
            noun = "question" if questions_count == 1 else "questions"
            _add(
                date.max,
                AttentionItem(
                    key="questions_pending",
                    severity="info",
                    title=f"{questions_count} trip {noun} awaiting an answer",
                    count=questions_count,
                    tab="questions",
                ),
            )

    sortable.sort(key=lambda entry: (entry[0], entry[1], entry[2]))
    return [item for _, _, _, item in sortable]
