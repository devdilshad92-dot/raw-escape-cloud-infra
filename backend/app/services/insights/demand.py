"""How fast departures are filling, and what people ask for that is not on sale.

Counts seats, not bookings. Moves between departures and holds that were never paid are left out.
"""

import uuid
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import (
    Batch,
    BatchWaitlistEntry,
    Booking,
    BookingCancellation,
    BookingTransfer,
    EnquiryLead,
    Trip,
)
from app.schemas.insights import (
    DemandResponse,
    DepartureDemand,
    InsightsConfig,
    SellOutEstimate,
    UnmetDemand,
)
from app.services.departures import ACTIVE_BOOKING_STATUSES
from app.services.insights.settings import get_insights_config

NO_HISTORY = "Not enough historical data for a reliable estimate."
OPEN_LEAD_STATUSES = ("NEW", "CONTACTED", "QUALIFIED", "QUOTED")


def _percent(part: int, whole: int) -> int:
    return round(part * 100 / whole) if whole > 0 else 0


def classify_pace(
    *, occupancy: int, days_to_start: int, new_7d: int, seats_left: int, config: InsightsConfig
) -> tuple[str, str]:
    if seats_left <= 0:
        return "NORMAL", "Sold out."
    if new_7d >= config.fast_seats_per_week:
        return "FAST", f"{new_7d} seats booked in the last 7 days."
    if days_to_start <= config.slow_alert_days and occupancy < config.slow_occupancy_percent:
        unit = "day" if days_to_start == 1 else "days"
        return "SLOW", f"{occupancy}% full with {days_to_start} {unit} to go."
    return "NORMAL", f"{new_7d} seats booked in the last 7 days."


def estimate_sell_out(
    *,
    today: date,
    start: date,
    seats_left: int,
    net_7d: int,
    net_14d: int,
    past: int,
    config: InsightsConfig,
) -> SellOutEstimate | None:
    """A date range from this departure's own recent pace, only once the trek has a track record."""
    if past < config.min_past_departures or seats_left <= 0 or net_14d < 3 or net_7d <= 0:
        return None
    days = sorted((-(-seats_left * 7 // net_7d), -(-seats_left * 14 // net_14d)))
    if days[1] > (start - today).days:
        return None
    return SellOutEstimate(
        earliest=today + timedelta(days=days[0]),
        latest=today + timedelta(days=days[1]),
        evidence=(
            f"{net_7d} seats in 7 days and {net_14d} in 14, with {seats_left} left. "
            f"Based on {past} finished departures."
        ),
    )


async def get_demand(
    db: AsyncSession, *, config: InsightsConfig | None = None, with_unmet: bool = True
) -> DemandResponse:
    config = config or await get_insights_config(db)
    today = today_ist()
    now = datetime.now(UTC)
    pairs = [
        (batch, trip)
        for batch, trip in (
            await db.execute(
                select(Batch, Trip)
                .join(Trip, Trip.id == Batch.trip_id)
                .where(Batch.start_date >= today, Batch.status.in_(("OPEN", "FULL")))
                .order_by(Batch.start_date, Batch.batch_code)
            )
        ).all()
    ]
    ids = [b.id for b, _ in pairs]
    since = now - timedelta(days=14)
    travelling: dict[uuid.UUID, int] = {}
    gained: dict[uuid.UUID, list[tuple[datetime, int]]] = defaultdict(list)
    lost: dict[uuid.UUID, list[tuple[datetime, int]]] = defaultdict(list)
    waiting: dict[uuid.UUID, int] = {}
    if ids:
        for batch_id, seats in (
            await db.execute(
                select(Booking.batch_id, func.sum(Booking.seat_count))
                .where(Booking.batch_id.in_(ids), Booking.status.in_(ACTIVE_BOOKING_STATUSES))
                .group_by(Booking.batch_id)
            )
        ).all():
            travelling[batch_id] = int(seats)
        # Seats a booking started with: what is left plus what was cancelled or moved away.
        cut = (
            select(func.coalesce(func.sum(BookingCancellation.seats), 0))
            .where(
                BookingCancellation.booking_id == Booking.id,
                BookingCancellation.whole_booking.is_(False),
            )
            .scalar_subquery()
        )
        moved = (
            select(func.coalesce(func.sum(BookingTransfer.seats), 0))
            .where(
                BookingTransfer.booking_id == Booking.id,
                BookingTransfer.new_booking_id.is_not(None),
            )
            .scalar_subquery()
        )
        made_by_move = select(BookingTransfer.new_booking_id).where(
            BookingTransfer.new_booking_id.is_not(None)
        )
        for batch_id, at, seats in (
            await db.execute(
                select(
                    Booking.batch_id, Booking.confirmed_at, Booking.seat_count + cut + moved
                ).where(
                    Booking.batch_id.in_(ids),
                    Booking.confirmed_at >= since,
                    Booking.id.not_in(made_by_move),
                )
            )
        ).all():
            gained[batch_id].append((_utc(at), int(seats)))
        for batch_id, at, seats in (
            await db.execute(
                select(Booking.batch_id, BookingCancellation.created_at, BookingCancellation.seats)
                .join(Booking, Booking.id == BookingCancellation.booking_id)
                .where(Booking.batch_id.in_(ids), BookingCancellation.created_at >= since)
            )
        ).all():
            lost[batch_id].append((_utc(at), int(seats)))
        # Confirmed bookings closed without the seat cancellation screen.
        for batch_id, at, seats in (
            await db.execute(
                select(Booking.batch_id, Booking.cancelled_at, Booking.seat_count).where(
                    Booking.batch_id.in_(ids),
                    Booking.confirmed_at.is_not(None),
                    Booking.cancelled_at >= since,
                    Booking.id.not_in(
                        select(BookingCancellation.booking_id).where(
                            BookingCancellation.whole_booking.is_(True)
                        )
                    ),
                )
            )
        ).all():
            lost[batch_id].append((_utc(at), int(seats)))
        waiting = {
            b: int(n)
            for b, n in (
                await db.execute(
                    select(
                        BatchWaitlistEntry.batch_id, func.sum(BatchWaitlistEntry.seats_requested)
                    )
                    .where(BatchWaitlistEntry.batch_id.in_(ids))
                    .group_by(BatchWaitlistEntry.batch_id)
                )
            ).all()
        }
    history = await _past_occupancy(db, {t.id for _, t in pairs}, today)

    def seats_since(rows: list[tuple[datetime, int]], days: int) -> int:
        edge = now - timedelta(days=days)
        return sum(seats for at, seats in rows if at >= edge)

    departures: list[DepartureDemand] = []
    for batch, trip in pairs:
        on_board = travelling.get(batch.id, 0)
        sellable = max(0, batch.total_seats - batch.blocked_seats)
        occupancy = _percent(on_board, sellable)
        days_left = (batch.start_date - today).days
        new_7d = seats_since(gained[batch.id], 7)
        lost_7d = seats_since(lost[batch.id], 7)
        pace, reason = classify_pace(
            occupancy=occupancy,
            days_to_start=days_left,
            new_7d=new_7d,
            seats_left=batch.seats_left,
            config=config,
        )
        past = history.get(trip.id, [])
        enough = len(past) >= config.min_past_departures
        departures.append(
            DepartureDemand(
                batch_id=batch.id,
                trip_title=trip.title,
                batch_code=batch.batch_code,
                start_date=batch.start_date,
                days_to_start=days_left,
                booking_closes_at=batch.booking_closes_at,
                travelling_seats=on_board,
                sellable_seats=sellable,
                seats_left=max(0, batch.seats_left),
                occupancy_percent=occupancy,
                new_seats_24h=seats_since(gained[batch.id], 1),
                new_seats_7d=new_7d,
                lost_seats_7d=lost_7d,
                waitlist_seats=waiting.get(batch.id, 0),
                pace=pace,  # type: ignore[arg-type]
                pace_reason=reason,
                usual_occupancy_percent=round(sum(past) / len(past)) if enough else None,
                past_departures=len(past),
                sell_out=estimate_sell_out(
                    today=today,
                    start=batch.start_date,
                    seats_left=batch.seats_left,
                    net_7d=new_7d - lost_7d,
                    net_14d=seats_since(gained[batch.id], 14) - seats_since(lost[batch.id], 14),
                    past=len(past),
                    config=config,
                ),
                history_note=None if enough else NO_HISTORY,
            )
        )
    return DemandResponse(
        departures=departures,
        unmet=await _unmet(db, pairs, waiting, today) if with_unmet else [],
        calculated_at=now,
    )


def _utc(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


async def _past_occupancy(
    db: AsyncSession, trip_ids: set[uuid.UUID], today: date
) -> dict[uuid.UUID, list[int]]:
    if not trip_ids:
        return {}
    rows = await db.execute(
        select(
            Batch.trip_id,
            Batch.total_seats - Batch.blocked_seats,
            func.coalesce(func.sum(Booking.seat_count), 0),
        )
        .outerjoin(
            Booking,
            (Booking.batch_id == Batch.id) & Booking.status.in_(ACTIVE_BOOKING_STATUSES),
        )
        .where(Batch.trip_id.in_(trip_ids), Batch.end_date < today, Batch.status != "CANCELLED")
        .group_by(Batch.id)
    )
    found: dict[uuid.UUID, list[int]] = defaultdict(list)
    for trip_id, sellable, seats in rows.all():
        found[trip_id].append(_percent(int(seats), int(sellable)))
    return found


async def _unmet(
    db: AsyncSession,
    pairs: list[tuple[Batch, Trip]],
    waiting: dict[uuid.UUID, int],
    today: date,
) -> list[UnmetDemand]:
    trips = {
        t.id: t
        for t in (
            await db.scalars(select(Trip).where(Trip.is_published.is_(True)).order_by(Trip.title))
        )
    }
    on_full: dict[uuid.UUID, int] = defaultdict(int)
    months: dict[uuid.UUID, set[int]] = defaultdict(set)
    for batch, trip in pairs:
        if batch.seats_left <= 0:
            on_full[trip.id] += waiting.get(batch.id, 0)
        else:
            months[trip.id].add(batch.start_date.month)
    by_slug = {t.slug: t.id for t in trips.values()}
    wanted: dict[uuid.UUID, dict[int, int]] = defaultdict(dict)
    for slug, month, count in (
        await db.execute(
            select(
                EnquiryLead.interested_trip_slug,
                EnquiryLead.preferred_month,
                func.count(EnquiryLead.id),
            )
            .where(
                EnquiryLead.status.in_(OPEN_LEAD_STATUSES),
                EnquiryLead.interested_trip_slug.is_not(None),
                EnquiryLead.preferred_month.is_not(None),
            )
            .group_by(EnquiryLead.interested_trip_slug, EnquiryLead.preferred_month)
        )
    ).all():
        trip_id = by_slug.get(slug)
        if trip_id is not None and month not in months[trip_id]:
            wanted[trip_id][int(month)] = int(count)
    result = []
    for trip_id, trip in trips.items():
        seats, leads = on_full.get(trip_id, 0), dict(sorted(wanted.get(trip_id, {}).items()))
        if not seats and not leads:
            continue
        parts = []
        if seats:
            parts.append(f"{seats} waitlisted seats on full departures")
        if leads:
            names = ", ".join(f"{date(2000, m, 1):%B} ({n})" for m, n in leads.items())
            parts.append(f"open leads for months with no seats on sale: {names}")
        result.append(
            UnmetDemand(
                trip_id=trip_id,
                trip_title=trip.title,
                waitlist_seats_on_full=seats,
                lead_months_without_departure=leads,
                reason="; ".join(parts) + ".",
            )
        )
    return result
