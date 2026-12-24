"""Who to contact next, and why. Staff always send the message themselves."""

import uuid
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import today_ist
from app.core.config import get_settings
from app.core.phone import to_e164
from app.models import (
    Batch,
    BatchWaitlistEntry,
    Booking,
    Customer,
    EnquiryLead,
    MessageLog,
    Quotation,
    Review,
    Trip,
)
from app.schemas.insights import (
    FollowUpItem,
    InsightsConfig,
    LeadPrioritiesResponse,
    LeadPriority,
    ScorePart,
    WaitlistMatch,
)
from app.services.departures import ACTIVE_BOOKING_STATUSES
from app.services.follow_up_consent import (
    ABANDONED_CHECKOUT_STATUSES,
    booking_follow_up_block,
    booking_reminder_block,
)
from app.services.insights.demand import OPEN_LEAD_STATUSES
from app.services.insights.settings import get_insights_config
from app.services.insights.travel_dates import ist_day
from app.services.travel_credits import add_months

_GROUP_SHARE = {"1": 0.2, "2-3": 0.5, "4-6": 0.8, "7+": 1.0}
_STAGE_SHARE = {"NEW": 0.25, "CONTACTED": 0.5, "QUALIFIED": 0.8, "QUOTED": 1.0}


def _first_name(name: str) -> str:
    return (name.strip().split() or ["there"])[0]


def rank_waitlist(
    entries: list[BatchWaitlistEntry], seats_left: int, *, exact_first: bool
) -> list[tuple[BatchWaitlistEntry, int, bool]]:
    """Groups that fit the free seats, with their place in the queue. Groups are never split."""
    queue = [
        (entry, position, entry.seats_requested == seats_left)
        for position, entry in enumerate(entries, start=1)
        if entry.seats_requested <= seats_left
    ]
    if exact_first:
        queue.sort(key=lambda row: (not row[2], row[1]))
    return queue


async def waitlist_matches(db: AsyncSession) -> list[WaitlistMatch]:
    config = await get_insights_config(db)
    today, now = today_ist(), datetime.now(UTC)
    rows = (
        await db.execute(
            select(BatchWaitlistEntry, Batch, Trip.title)
            .join(Batch, Batch.id == BatchWaitlistEntry.batch_id)
            .join(Trip, Trip.id == Batch.trip_id)
            .where(
                Batch.start_date >= today,
                Batch.status == "OPEN",
                or_(Batch.booking_closes_at.is_(None), Batch.booking_closes_at > now),
            )
            .order_by(Batch.start_date, Batch.id, BatchWaitlistEntry.created_at)
        )
    ).all()
    grouped: dict[uuid.UUID, list[BatchWaitlistEntry]] = defaultdict(list)
    batches: dict[uuid.UUID, tuple[Batch, str]] = {}
    for entry, batch, title in rows:
        grouped[batch.id].append(entry)
        batches[batch.id] = (batch, title)
    booked: set[tuple[uuid.UUID, str]] = set()
    if batches:
        booked = {
            (batch_id, to_e164(phone) or phone)
            for batch_id, phone in (
                await db.execute(
                    select(Booking.batch_id, Booking.lead_phone).where(
                        Booking.batch_id.in_(batches),
                        Booking.status.in_(ACTIVE_BOOKING_STATUSES),
                    )
                )
            ).all()
        }
    found: list[WaitlistMatch] = []
    for batch_id, entries in grouped.items():
        batch, title = batches[batch_id]
        if batch.seats_left <= 0:
            continue
        still_waiting = [
            e for e in entries if (batch_id, to_e164(e.phone) or e.phone) not in booked
        ]
        for entry, position, exact in rank_waitlist(
            still_waiting, batch.seats_left, exact_first=config.waitlist_exact_fit_first
        ):
            noun = "seat" if entry.seats_requested == 1 else "seats"
            day = f"{batch.start_date.day} {batch.start_date:%b}"
            found.append(
                WaitlistMatch(
                    entry_id=entry.id,
                    batch_id=batch_id,
                    trip_title=title,
                    batch_code=batch.batch_code,
                    start_date=batch.start_date,
                    name=entry.name,
                    phone=entry.phone,
                    whatsapp_opt_in=entry.whatsapp_opt_in,
                    seats_requested=entry.seats_requested,
                    seats_left=batch.seats_left,
                    position=position,
                    exact_fit=exact,
                    already_notified=entry.notified_at is not None,
                    reason=(
                        f"Number {position} in the queue. Wants {entry.seats_requested} {noun}, "
                        f"{batch.seats_left} free" + (", an exact fit." if exact else ".")
                    ),
                    message=(
                        f"Hi {_first_name(entry.name)}, seats have opened on {title} ({day}). "
                        f"You asked for {entry.seats_requested} {noun}. "
                        "Shall we book them for you?"
                    ),
                )
            )
    return found


def score_lead_priority(
    lead: EnquiryLead,
    *,
    config: InsightsConfig,
    today: date,
    days_to_departure: int | None,
    returning: bool,
) -> LeadPriority:
    """0 to 100 from facts on the lead itself, with the points each one earned."""
    weights = config.lead_weights
    if lead.follow_up_on is not None:
        late = (today - lead.follow_up_on).days
        follow = 1.0 if late >= 0 else 0.4 if late >= -2 else 0.0
        follow_label = "Follow-up is due" if late >= 0 else "Follow-up is planned"
    else:
        follow = 1.0 if lead.status == "NEW" else 0.3
        follow_label = "Not contacted yet" if lead.status == "NEW" else "No follow-up date set"
    if days_to_departure is None:
        near, near_label = 0.0, "No matching departure with seats"
    else:
        near = 1.0 if days_to_departure <= 14 else 0.7 if days_to_departure <= 45 else 0.4
        near_label = f"Departure with seats in {days_to_departure} days"
    interest = (0.6 if lead.interested_trip_slug else 0) + (0.4 if lead.preferred_month else 0)
    raw = [
        (follow_label, follow, weights.follow_up),
        (near_label, near, weights.departure),
        (f"Stage: {lead.status.title()}", _STAGE_SHARE.get(lead.status, 0.0), weights.stage),
        (
            f"Group of {lead.group_size}" if lead.group_size else "Group size not known",
            _GROUP_SHARE.get(lead.group_size or "", 0.0),
            weights.group_size,
        ),
        ("Trek and month chosen" if interest == 1 else "Trek or month", interest, weights.interest),
        (
            "Travelled with us before" if returning else "New customer",
            1.0 if returning else 0.0,
            weights.returning,
        ),
    ]
    parts = [ScorePart(label=n, points=round(share * top), max_points=top) for n, share, top in raw]
    score = min(100, sum(p.points for p in parts))
    level = (
        "HIGH"
        if score >= config.lead_high_from
        else "MEDIUM"
        if score >= config.lead_medium_from
        else "LOW"
    )
    return LeadPriority(lead_id=lead.id, score=score, level=level, parts=parts)  # type: ignore[arg-type]


async def lead_priorities(db: AsyncSession, *, limit: int = 500) -> LeadPrioritiesResponse:
    """Order for open leads. Nobody is hidden or rejected because of a score."""
    config = await get_insights_config(db)
    if not config.lead_priority_enabled:
        return LeadPrioritiesResponse(enabled=False, items=[])
    today = today_ist()
    leads = list(
        await db.scalars(
            select(EnquiryLead)
            .where(EnquiryLead.status.in_(OPEN_LEAD_STATUSES))
            .order_by(EnquiryLead.created_at.desc())
            .limit(limit)
        )
    )
    departures: dict[str, list[date]] = defaultdict(list)
    for slug, start in (
        await db.execute(
            select(Trip.slug, Batch.start_date)
            .join(Batch, Batch.trip_id == Trip.id)
            .where(
                Batch.start_date >= today,
                Batch.status == "OPEN",
                Batch.total_seats > Batch.booked_seats + Batch.reserved_seats + Batch.blocked_seats,
            )
            .order_by(Batch.start_date)
        )
    ).all():
        departures[slug].append(start)
    travelled = set(
        await db.scalars(
            select(Customer.phone)
            .join(Booking, Booking.customer_id == Customer.id)
            .where(Booking.status.in_(ACTIVE_BOOKING_STATUSES))
            .distinct()
        )
    )

    def next_days(lead: EnquiryLead) -> int | None:
        dates = departures.get(lead.interested_trip_slug or "", [])
        match = [d for d in dates if lead.preferred_month in (None, d.month)]
        return (match[0] - today).days if match else None

    items = [
        score_lead_priority(
            lead,
            config=config,
            today=today,
            days_to_departure=next_days(lead),
            returning=(to_e164(lead.phone) or lead.phone) in travelled,
        )
        for lead in leads
    ]
    items.sort(key=lambda item: -item.score)
    return LeadPrioritiesResponse(enabled=True, items=items)


def _short_day(day: date) -> str:
    return f"{day.day} {day:%b}"


async def _active_customers(db: AsyncSession, ids: set[uuid.UUID]) -> dict[uuid.UUID, Customer]:
    """Each customer id mapped to the surviving profile after merges."""
    from app.services.customers import resolve_active_customer

    found: dict[uuid.UUID, Customer] = {}
    for customer in await db.scalars(select(Customer).where(Customer.id.in_(ids))):
        found[customer.id] = await resolve_active_customer(db, customer)
    return found


async def _last_messaged(
    db: AsyncSession, purpose: str, column: Any, ids: list[uuid.UUID]
) -> dict[uuid.UUID, datetime]:
    """When each booking or customer last had this follow-up opened."""
    if not ids:
        return {}
    rows = await db.execute(
        select(column, func.max(MessageLog.created_at))
        .where(MessageLog.purpose == purpose, column.in_(ids))
        .group_by(column)
    )
    return {key: when for key, when in rows.all()}


# Enough for a 220-seat departure booked one seat at a time, without an unbounded page.
_REMINDER_LIMIT = 300


async def _booking_reminders(
    db: AsyncSession, config: InsightsConfig, today: date
) -> list[FollowUpItem]:
    """Balance due, missing traveller details and departure updates for active bookings."""
    from app.services.departures import booking_details_missing
    from app.services.payment_schedule import schedule_dues
    from app.services.public_catalog import format_inr

    horizon = today + timedelta(
        days=max(
            config.balance_reminder_days,
            config.roster_reminder_days,
            config.departure_update_days,
        )
    )
    rows = (
        await db.execute(
            select(Booking, Batch, Trip.title)
            .join(Batch, Batch.id == Booking.batch_id)
            .join(Trip, Trip.id == Batch.trip_id)
            .where(
                Booking.status.in_(ACTIVE_BOOKING_STATUSES),
                Batch.start_date >= today,
                Batch.start_date <= horizon,
            )
            .options(selectinload(Booking.travelers))
            .order_by(Batch.start_date, Booking.created_at)
            .limit(_REMINDER_LIMIT)
        )
    ).all()
    # Instalment schedules can fall due long before departure.
    scheduled = (
        await db.execute(
            select(Booking, Batch, Trip.title)
            .join(Batch, Batch.id == Booking.batch_id)
            .join(Trip, Trip.id == Batch.trip_id)
            .where(
                Booking.status.in_(ACTIVE_BOOKING_STATUSES),
                Booking.balance_due_inr > 0,
                Booking.payment_schedule_revision > 0,
                Batch.start_date > horizon,
            )
            .options(selectinload(Booking.travelers))
            .limit(_REMINDER_LIMIT)
        )
    ).all()
    all_rows = rows + scheduled
    if not all_rows:
        return []
    dues = await schedule_dues(db, [(b, batch.start_date) for b, batch, _ in all_rows])
    customers = await _active_customers(
        db, {b.customer_id for b, _, _ in all_rows if b.customer_id is not None}
    )
    ids = [b.id for b, _, _ in all_rows]
    last = {
        purpose: await _last_messaged(db, purpose, MessageLog.booking_id, ids)
        for purpose in ("BALANCE_REMINDER", "ROSTER_REMINDER", "DEPARTURE_UPDATE")
    }
    out: list[FollowUpItem] = []
    for booking, batch, title in all_rows:
        customer = customers.get(booking.customer_id) if booking.customer_id else None
        block = booking_reminder_block(booking, customer)
        first = _first_name(booking.lead_name)
        start = _short_day(batch.start_date)
        days_left = (batch.start_date - today).days
        base: dict[str, Any] = {
            "name": booking.lead_name,
            "phone": to_e164(booking.lead_phone) or booking.lead_phone,
            "booking_id": booking.id,
            "customer_id": customer.id if customer else None,
            "can_whatsapp": block is None,
            "consent_note": block,
        }
        vars_ = {
            "name": booking.lead_name,
            "trip": title,
            "date": start,
            "reference": booking.public_reference,
        }

        due = dues.get(booking.id)
        if booking.balance_due_inr > 0 and (
            (due is not None and due[0] <= today + timedelta(days=config.balance_reminder_days))
            or (due is None and days_left <= config.balance_reminder_days)
        ):
            if due is not None:
                # Overdue instalments first; otherwise the next one (it may be due today).
                overdue = due[2] > 0
                amount_inr = (due[2] if overdue else due[1]) // 100
                when = "overdue" if overdue else f"due {_short_day(due[0])}"
                detail = f"Instalment of {format_inr(amount_inr)} {when} for {title} on {start}"
                on_date = due[0]
            else:
                amount_inr = booking.balance_due_inr
                detail = f"Balance of {format_inr(amount_inr)} before {title} on {start}"
                on_date = batch.start_date
            out.append(
                FollowUpItem(
                    key=f"BALANCE_REMINDER:{booking.id}",
                    kind="BALANCE_REMINDER",
                    detail=detail,
                    on_date=on_date,
                    message=(
                        f"Hi {first}, a payment of {format_inr(amount_inr)} is due for your "
                        f"{title} trip on {start} (booking {booking.public_reference}). "
                        "Shall we send you the payment link?"
                    ),
                    template_vars={**vars_, "balance": format_inr(amount_inr)},
                    last_messaged_at=last["BALANCE_REMINDER"].get(booking.id),
                    **base,
                )
            )

        missing = booking_details_missing(booking)
        if missing and days_left <= config.roster_reminder_days:
            out.append(
                FollowUpItem(
                    key=f"ROSTER_REMINDER:{booking.id}",
                    kind="ROSTER_REMINDER",
                    detail=(
                        f"{missing} of {booking.seat_count} traveller(s) still need name and ID "
                        f"for {title} on {start}"
                    ),
                    on_date=batch.start_date,
                    message=(
                        f"Hi {first}, we still need the name and ID details for {missing} "
                        f"traveller(s) on your {title} trip on {start}. "
                        "Could you send them or fill in the booking link?"
                    ),
                    template_vars=vars_,
                    last_messaged_at=last["ROSTER_REMINDER"].get(booking.id),
                    **base,
                )
            )

        if days_left <= config.departure_update_days:
            when = "today" if days_left == 0 else f"in {days_left} day(s)"
            out.append(
                FollowUpItem(
                    key=f"DEPARTURE_UPDATE:{booking.id}",
                    kind="DEPARTURE_UPDATE",
                    detail=f"{title} leaves {when}, on {start}",
                    on_date=batch.start_date,
                    message=(
                        f"Hi {first}, your {title} trip starts on {start}. "
                        "We will share the pickup time and point shortly."
                    ),
                    template_vars=vars_,
                    last_messaged_at=last["DEPARTURE_UPDATE"].get(booking.id),
                    **base,
                )
            )
    return out


async def follow_ups(db: AsyncSession) -> list[FollowUpItem]:
    """People worth a message: unpaid checkouts, quotes about to lapse, reviews, quiet customers."""
    config = await get_insights_config(db)
    today = today_ist()
    items: list[FollowUpItem] = []

    recent = datetime.now(UTC) - timedelta(days=7)
    dropped = (
        await db.execute(
            select(Booking, Batch, Trip.title)
            .join(Batch, Batch.id == Booking.batch_id)
            .join(Trip, Trip.id == Batch.trip_id)
            .where(
                Booking.status.in_(ABANDONED_CHECKOUT_STATUSES),
                Booking.created_at >= recent,
                Batch.start_date >= today,
                Batch.status == "OPEN",
            )
            .order_by(Booking.created_at.desc())
        )
    ).all()
    paid_since: set[str] = set()
    if dropped:
        paid_since = {
            to_e164(p) or p
            for p in await db.scalars(
                select(Booking.lead_phone).where(
                    Booking.confirmed_at >= recent, Booking.status.in_(ACTIVE_BOOKING_STATUSES)
                )
            )
        }
    seen: set[str] = set()
    latest: list[tuple[Booking, Batch, str]] = []
    for booking, batch, title in dropped:
        phone = to_e164(booking.lead_phone) or booking.lead_phone
        if phone in paid_since or phone in seen:
            continue
        # The newest checkout for a number decides, including its consent answer.
        seen.add(phone)
        latest.append((booking, batch, title))
    customers = await _active_customers(
        db, {b.customer_id for b, _, _ in latest if b.customer_id is not None}
    )
    messaged = await _last_messaged(
        db, "ABANDONED_CHECKOUT", MessageLog.booking_id, [b.id for b, _, _ in latest]
    )
    # Reopens checkout for the same departure and seat count; the old hold has expired.
    site = get_settings().public_site_url.rstrip("/")
    for booking, batch, title in latest:
        customer = customers.get(booking.customer_id) if booking.customer_id else None
        block = booking_follow_up_block(booking, customer)
        items.append(
            FollowUpItem(
                key=f"ABANDONED_CHECKOUT:{booking.id}",
                kind="ABANDONED_CHECKOUT",
                name=booking.lead_name,
                phone=to_e164(booking.lead_phone) or booking.lead_phone,
                detail=f"Started {booking.seat_count} seat(s) on {title} but did not pay",
                on_date=ist_day(booking.created_at),
                message=(
                    f"Hi {_first_name(booking.lead_name)}, your booking for {title} on "
                    f"{_short_day(batch.start_date)} was not completed. Can we help you "
                    f"finish it? You can pick it up here: "
                    f"{site}/book/{batch.id}?seats={booking.seat_count}"
                ),
                booking_id=booking.id,
                customer_id=customer.id if customer else None,
                can_whatsapp=block is None,
                consent_note=block,
                template_vars={
                    "name": booking.lead_name,
                    "trip": title,
                    "date": _short_day(batch.start_date),
                    "reference": booking.public_reference,
                },
                last_messaged_at=messaged.get(booking.id),
            )
        )

    for quote, title in (
        await db.execute(
            select(Quotation, Trip.title)
            .join(Trip, Trip.id == Quotation.trip_id)
            .where(
                Quotation.status == "SENT",
                Quotation.valid_until >= today,
                Quotation.valid_until <= today + timedelta(days=config.quotation_expiry_days),
            )
            .order_by(Quotation.valid_until)
        )
    ).all():
        until = _short_day(quote.valid_until)
        # They asked for this quote, so a reminder is a reply, not a cold nudge.
        items.append(
            FollowUpItem(
                key=f"QUOTE_EXPIRING:{quote.id}",
                kind="QUOTE_EXPIRING",
                name=quote.customer_name,
                phone=quote.customer_phone,
                detail=f"Quotation {quote.reference} for {title} is valid until {until}",
                on_date=quote.valid_until,
                message=(
                    f"Hi {_first_name(quote.customer_name)}, our quotation for {title} is valid "
                    f"until {until}. Would you like to go ahead?"
                ),
                customer_id=quote.customer_id,
                lead_id=quote.lead_id,
                template_vars={
                    "name": quote.customer_name,
                    "trip": title,
                    "reference": quote.reference,
                },
            )
        )

    reviewed = {
        email.lower()
        for email in await db.scalars(
            select(Review.contact_email).where(Review.contact_email.is_not(None))
        )
        if email
    }
    finished = [
        row
        for row in (
            await db.execute(
                select(Booking, Batch, Trip.title)
                .join(Batch, Batch.id == Booking.batch_id)
                .join(Trip, Trip.id == Batch.trip_id)
                .where(
                    Booking.status.in_(ACTIVE_BOOKING_STATUSES),
                    Booking.whatsapp_opt_in.is_(True),
                    Batch.end_date < today,
                    Batch.end_date >= today - timedelta(days=config.review_request_days),
                )
                .order_by(Batch.end_date.desc(), Booking.created_at)
            )
        ).all()
        if row[0].lead_email.lower() not in reviewed
    ]
    customers = await _active_customers(
        db, {b.customer_id for b, _, _ in finished if b.customer_id is not None}
    )
    messaged = await _last_messaged(
        db, "REVIEW_REQUEST", MessageLog.booking_id, [b.id for b, _, _ in finished]
    )
    for booking, batch, title in finished:
        customer = customers.get(booking.customer_id) if booking.customer_id else None
        block = booking_follow_up_block(booking, customer)
        items.append(
            FollowUpItem(
                key=f"REVIEW_REQUEST:{booking.id}",
                kind="REVIEW_REQUEST",
                name=booking.lead_name,
                phone=to_e164(booking.lead_phone) or booking.lead_phone,
                detail=f"Finished {title}; no review yet",
                on_date=batch.end_date,
                message=(
                    f"Hi {_first_name(booking.lead_name)}, thank you for joining us on {title}. "
                    "Would you share a short review of your trek?"
                ),
                booking_id=booking.id,
                customer_id=customer.id if customer else None,
                can_whatsapp=block is None,
                consent_note=block,
                template_vars={
                    "name": booking.lead_name,
                    "trip": title,
                    "date": _short_day(batch.start_date),
                    "reference": booking.public_reference,
                },
                last_messaged_at=messaged.get(booking.id),
            )
        )

    items.extend(await _booking_reminders(db, config, today))

    # Marketing, so only people who agreed to it.
    last_trek = func.max(Batch.end_date)
    quiet_before = add_months(today, -config.inactive_customer_months)
    quiet = (
        await db.execute(
            select(Customer, last_trek)
            .join(Booking, Booking.customer_id == Customer.id)
            .join(Batch, Batch.id == Booking.batch_id)
            .where(
                Customer.marketing_consent.is_(True),
                Customer.merged_into_id.is_(None),
                Booking.status.in_(ACTIVE_BOOKING_STATUSES),
            )
            .group_by(Customer.id)
            .having(last_trek < quiet_before)
            .order_by(last_trek.desc())
            .limit(100)
        )
    ).all()
    messaged = await _last_messaged(
        db, "INACTIVE_CUSTOMER", MessageLog.customer_id, [c.id for c, _ in quiet]
    )
    for customer, ended in quiet:
        items.append(
            FollowUpItem(
                key=f"INACTIVE_CUSTOMER:{customer.id}",
                kind="INACTIVE_CUSTOMER",
                name=customer.full_name,
                phone=customer.phone,
                detail=f"Last trek ended {ended.day} {ended:%b %Y}",
                on_date=ended,
                message=(
                    f"Hi {_first_name(customer.full_name)}, we have new trek dates coming up. "
                    "Shall we send you the list?"
                ),
                customer_id=customer.id,
                template_vars={"name": customer.full_name},
                last_messaged_at=messaged.get(customer.id),
            )
        )
    return items
