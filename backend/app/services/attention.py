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
    Quotation,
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
from app.services.cancellations import unpaid_cancellations
from app.services.departures import (
    booking_details_missing,
    effective_min_seats,
    get_operations_config,
    load_departure_bulk_data,
    readiness_for,
)
from app.services.insights.content import data_quality
from app.services.insights.demand import get_demand
from app.services.insights.finance_review import finance_review
from app.services.insights.money import load_projections
from app.services.insights.settings import get_insights_config

# Why each item matters and what to do about it. Read once, acted on every day.
_GUIDE: dict[str, tuple[str, str]] = {
    "leader_missing": ("Travellers are booked and nobody leads them.", "Assign a trek leader"),
    "departure_blocked": ("These checks must be done before it leaves.", "Finish the open checks"),
    "balance_due": ("Balances are harder to collect after departure.", "Collect the balances"),
    "details_missing": ("Permits and insurance need names and ID.", "Ask for the missing details"),
    "permits_pending": ("Groups are turned back without a permit.", "Arrange the permits"),
    "below_min_seats": ("The departure is below the seats you need.", "Fill seats or decide early"),
    "resource_shortfall": ("Someone may be left without a place.", "Add a vehicle or room"),
    "below_break_even": ("It loses money at today's bookings.", "Review costs and open seats"),
    "demand_slow": ("Few seats are sold and the date is close.", "Promote this departure"),
    "demand_fast": ("Seats are going quickly.", "Check whether another date is possible"),
    "coordinator_on_leave": ("The leader marked time off on these dates.", "Choose another leader"),
    "incident_open": ("An incident still needs a decision.", "Review the incident"),
    "refunds_pending": ("Customers are waiting for their money.", "Complete the refunds"),
    "cancellation_refunds_due": ("Cancelled seats still hold money.", "Return the money"),
    "approvals_pending": ("Unapproved expenses are left out of profit.", "Approve or reject them"),
    "vendor_bills_due": ("Late payment can cost a booking.", "Pay or update the bills"),
    "finance_checks": ("These records may be mistakes.", "Check each one"),
    "leads_waiting": ("New leads go cold quickly.", "Contact them"),
    "followups_due": ("A promised follow-up is due.", "Follow up today"),
    "quotations_expiring": ("These quotations stop being valid soon.", "Ask for a decision"),
    "waitlist_ready": ("Seats are free and people are waiting.", "Offer them the seats"),
    "online_booking_paused": ("Customers cannot book on the website.", "Switch it on when ready"),
    "offers_paused": ("Customers cannot use these right now.", "Resume them when ready"),
    "change_requests": ("A customer is waiting for an answer.", "Answer the requests"),
    "content_gaps": ("Customers see pages with missing details.", "Complete the trek pages"),
    "reviews_pending": ("Reviews are hidden until you approve them.", "Approve or reject"),
    "questions_pending": ("People ask before they book.", "Answer the questions"),
}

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

    sees_money = has_capability(
        admin,
        StaffCapability.MANAGE_EXPENSES,
        {AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.FINANCE_MANAGER},
    ) and (is_ops or is_finance)

    today = today_ist()
    now = datetime.now(UTC)
    insights = await get_insights_config(db)
    config = await get_operations_config(db)
    sortable: list[tuple[int, date, str, AttentionItem]] = []

    def _add(sort_date: date, item: AttentionItem) -> None:
        item.id = f"{item.key}:{item.batch_id}" if item.batch_id else item.key
        item.why, item.action = _GUIDE[item.key]
        item.calculated_at = now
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
            readiness = readiness_for(batch, trip, bulk, config)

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
                open_mandatory = [c for c in readiness.checks if c.mandatory and not c.done]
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
                            figures=[
                                f"{c.label}: {c.detail}" if c.detail else c.label
                                for c in open_mandatory
                            ],
                        ),
                    )
                short = [
                    c
                    for c in readiness.checks
                    if c.key in {"vehicle_seats", "room_beds"} and not c.done
                ]
                if short:
                    _add(
                        batch.start_date,
                        AttentionItem(
                            key="resource_shortfall",
                            severity="high",
                            title=f"{prefix} {when} with too few seats or beds",
                            count=len(short),
                            tab="departures",
                            batch_id=batch.id,
                            figures=[c.detail or c.label for c in short],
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

        if sees_money and insights.break_even_alerts_enabled:
            edge = today + timedelta(days=insights.break_even_alert_days)
            near = list(
                (
                    await db.execute(
                        select(Batch, Trip)
                        .join(Trip, Trip.id == Batch.trip_id)
                        .where(
                            Batch.start_date >= today,
                            Batch.start_date <= edge,
                            Batch.status != "CANCELLED",
                        )
                    )
                ).all()
            )
            forecasts = await load_projections(db, [(b, t) for b, t in near])
            for batch, trip in near:
                forecast = forecasts[batch.id]
                if forecast.break_even_status in {"COSTS_MISSING", "REACHED"}:
                    continue
                needed = forecast.seats_needed
                loss = -forecast.projected_profit_paise // 100
                _add(
                    batch.start_date,
                    AttentionItem(
                        key="below_break_even",
                        severity="medium",
                        title=(
                            f"{trip.title} · {batch.batch_code} "
                            + (
                                f"needs {needed} more seat(s) to break even"
                                if needed
                                else "cannot break even with the seats it has"
                            )
                        ),
                        count=needed or 1,
                        tab="departures",
                        batch_id=batch.id,
                        figures=[f"₹{loss:,} short with {forecast.travellers} travellers"],
                    ),
                )

        if (is_ops or is_finance) and insights.demand_alerts_enabled:
            demand = await get_demand(db, config=insights, with_unmet=False)
            for row in demand.departures:
                if row.pace == "NORMAL":
                    continue
                slow = row.pace == "SLOW"
                _add(
                    row.start_date,
                    AttentionItem(
                        key="demand_slow" if slow else "demand_fast",
                        severity="medium" if slow else "info",
                        title=f"{row.trip_title} · {row.batch_code} is "
                        + ("selling slowly" if slow else "selling fast"),
                        count=row.seats_left,
                        tab="demand",
                        batch_id=row.batch_id,
                        figures=[row.pace_reason, f"{row.seats_left} seats left"],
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
        unpaid = len(await unpaid_cancellations(db))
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

        review = await finance_review(db)
        # Old refunds, due bills and reimbursements have their own items and screens.
        checks = [
            i
            for i in review.items
            if i.check not in {"REFUND_OLD", "BILL_OVERDUE", "REIMBURSEMENT_WAITING"}
        ]
        if checks:
            noun = "record" if len(checks) == 1 else "records"
            _add(
                date.max,
                AttentionItem(
                    key="finance_checks",
                    severity="medium",
                    title=f"{len(checks)} money {noun} worth checking",
                    count=len(checks),
                    tab="checks",
                    figures=[i.title for i in checks[:3]],
                ),
            )

    if is_ops:
        expiring = list(
            await db.scalars(
                select(Quotation.reference)
                .where(
                    Quotation.status == "SENT",
                    Quotation.valid_until >= today,
                    Quotation.valid_until
                    <= today + timedelta(days=insights.quotation_expiry_days),
                )
                .order_by(Quotation.valid_until)
            )
        )
        if expiring:
            noun = "quotation" if len(expiring) == 1 else "quotations"
            _add(
                date.max,
                AttentionItem(
                    key="quotations_expiring",
                    severity="medium",
                    title=f"{len(expiring)} {noun} expiring soon",
                    count=len(expiring),
                    tab="quotations",
                    figures=expiring[:5],
                ),
            )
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

        pauses = (
            await db.execute(
                select(
                    SiteSettings.online_payments_paused,
                    SiteSettings.promo_codes_paused,
                    SiteSettings.squad_referrals_paused,
                    SiteSettings.group_discounts_paused,
                    SiteSettings.loyalty_paused,
                    SiteSettings.travel_credit_paused,
                )
                .order_by(SiteSettings.id.asc())
                .limit(1)
            )
        ).first()
        names = (
            "online payments",
            "promo codes",
            "squad codes",
            "group discounts",
            "loyalty points",
            "travel credit",
        )
        paused = [name for name, is_on in zip(names, pauses or (), strict=False) if is_on]
        if paused:
            _add(
                date.max,
                AttentionItem(
                    key="offers_paused",
                    severity="info",
                    title=f"Paused: {', '.join(paused)}",
                    count=len(paused),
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
        unfinished = [
            (t.title, [g for g in t.gaps if g.level == "REQUIRED"])
            for t in await data_quality(db)
            if t.is_published
        ]
        unfinished = [row for row in unfinished if row[1]]
        if unfinished:
            noun = "trek" if len(unfinished) == 1 else "treks"
            _add(
                date.max,
                AttentionItem(
                    key="content_gaps",
                    severity="medium",
                    title=f"{len(unfinished)} published {noun} with missing details",
                    count=len(unfinished),
                    tab="quality",
                    figures=[f"{title}: {gaps[0].message}" for title, gaps in unfinished[:5]],
                ),
            )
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
