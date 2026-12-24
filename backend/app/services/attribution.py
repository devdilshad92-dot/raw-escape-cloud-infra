"""From first enquiry to verified money, by the channel the customer first used.

Definitions (also shown to staff):
- The cohort is enquiries created in the chosen dates. Every later step counts enquiries, so
  opening a quotation five times or booking twice still counts one enquiry.
- A booking is credited to its linked enquiry, or to the enquiry behind its quotation, when it
  was made within ATTRIBUTION_WINDOW_DAYS of that enquiry. Nothing is guessed from names.
- Bookings made in the chosen dates with no enquiry behind them are reported as unknown origin,
  never spread over the channels.
- Money is captured payments minus processed refunds, to date.
- "Opened brochure" comes only from private links that staff made for that enquiry.
- Website brochure downloads are anonymous daily totals. They are shown next to the funnel and
  are not joined to it, because no download can be tied to a person.
"""

import uuid
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import distinct, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Booking,
    BookingStatus,
    BrochureDownloadDaily,
    BrochureShareLink,
    EnquiryLead,
    Payment,
    Quotation,
    QuotationEvent,
    QuotationEventKind,
    QuotationStatus,
    QuotationVersion,
    Refund,
)
from app.schemas.analytics_automation import AnalyticsAttribution, AnalyticsAttributionRow

ATTRIBUTION_WINDOW_DAYS = 90

_ACTIVE = {
    BookingStatus.CONFIRMED.value,
    BookingStatus.COMPLETED.value,
    BookingStatus.PARTIALLY_REFUNDED.value,
}


def _utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


async def get_attribution(
    db: AsyncSession,
    *,
    start_at: datetime,
    end_at: datetime,
    from_date: date,
    to_date: date,
    money_visible: bool,
) -> AnalyticsAttribution:
    in_cohort = (EnquiryLead.created_at >= start_at, EnquiryLead.created_at < end_at)
    channel = EnquiryLead.source_channel
    enquiries = (
        await db.execute(
            select(channel, func.count(EnquiryLead.id), func.count(distinct(EnquiryLead.phone)))
            .where(*in_cohort)
            .group_by(channel)
        )
    ).all()

    brochure_opened = {
        source: int(count)
        for source, count in (
            await db.execute(
                select(channel, func.count(distinct(EnquiryLead.id)))
                .join(BrochureShareLink, BrochureShareLink.lead_id == EnquiryLead.id)
                .where(*in_cohort, BrochureShareLink.open_count > 0)
                .group_by(channel)
            )
        ).all()
    }

    async def _leads_with_quote(*conditions) -> dict[str, int]:
        rows = await db.execute(
            select(channel, func.count(distinct(EnquiryLead.id)))
            .join(Quotation, Quotation.lead_id == EnquiryLead.id)
            .where(*in_cohort, *conditions)
            .group_by(channel)
        )
        return {source: int(count) for source, count in rows.all()}

    quoted = await _leads_with_quote(
        or_(
            Quotation.sent_at.is_not(None),
            select(QuotationVersion.id)
            .where(QuotationVersion.quotation_id == Quotation.id)
            .exists(),
        )
    )
    opened = await _leads_with_quote(
        select(QuotationEvent.id)
        .where(
            QuotationEvent.quotation_id == Quotation.id,
            QuotationEvent.kind == QuotationEventKind.OPENED.value,
        )
        .exists()
    )
    accepted = await _leads_with_quote(Quotation.status == QuotationStatus.ACCEPTED.value)

    origin_id = func.coalesce(Booking.enquiry_lead_id, Quotation.lead_id)
    # Only bookings that were confirmed at some point; an abandoned checkout is not a sale.
    linked = (
        await db.execute(
            select(
                Booking.id,
                Booking.status,
                Booking.seat_count,
                Booking.created_at,
                EnquiryLead.id.label("lead_id"),
                EnquiryLead.created_at.label("enquired_at"),
                channel.label("channel"),
            )
            .outerjoin(Quotation, Quotation.id == Booking.quotation_id)
            .join(EnquiryLead, EnquiryLead.id == origin_id)
            .where(*in_cohort, Booking.confirmed_at.is_not(None))
        )
    ).all()
    window = timedelta(days=ATTRIBUTION_WINDOW_DAYS)
    credited: dict[uuid.UUID, str] = {}
    booked: dict[str, set[uuid.UUID]] = defaultdict(set)
    seats: dict[str, int] = defaultdict(int)
    for row in linked:
        if not timedelta(0) <= _utc(row.created_at) - _utc(row.enquired_at) <= window:
            continue
        credited[row.id] = row.channel
        if row.status in _ACTIVE:
            booked[row.channel].add(row.lead_id)
            seats[row.channel] += row.seat_count

    unknown = (
        await db.execute(
            select(Booking.id, Booking.status, Booking.seat_count)
            .outerjoin(Quotation, Quotation.id == Booking.quotation_id)
            .where(
                Booking.created_at >= start_at,
                Booking.created_at < end_at,
                Booking.confirmed_at.is_not(None),
                origin_id.is_(None),
            )
        )
    ).all()
    unknown_active = [row for row in unknown if row.status in _ACTIVE]

    net: dict[str, int] = defaultdict(int)
    unknown_net = 0
    if money_visible:
        unknown_ids = {row.id for row in unknown}
        totals = await _net_paise(db, [*credited, *unknown_ids])
        for booking_id, source in credited.items():
            net[source] += totals.get(booking_id, 0)
        unknown_net = sum(totals.get(booking_id, 0) for booking_id in unknown_ids)

    downloads = await db.scalar(
        select(func.coalesce(func.sum(BrochureDownloadDaily.download_count), 0)).where(
            BrochureDownloadDaily.day >= from_date, BrochureDownloadDaily.day <= to_date
        )
    )
    rows = [
        AnalyticsAttributionRow(
            source=source,
            enquiries=int(count),
            people=int(people),
            brochure_opened=brochure_opened.get(source, 0),
            quoted=quoted.get(source, 0),
            quote_opened=opened.get(source, 0),
            quote_accepted=accepted.get(source, 0),
            booked=len(booked[source]),
            seats=seats[source],
            net_collections_paise=net[source] if money_visible else None,
        )
        for source, count, people in enquiries
    ]
    rows.sort(key=lambda r: (r.net_collections_paise or 0, r.booked, r.enquiries), reverse=True)
    return AnalyticsAttribution(
        window_days=ATTRIBUTION_WINDOW_DAYS,
        rows=rows,
        unknown_bookings=len(unknown_active),
        unknown_seats=sum(row.seat_count for row in unknown_active),
        unknown_net_collections_paise=unknown_net if money_visible else None,
        brochure_downloads=int(downloads or 0),
    )


async def _net_paise(db: AsyncSession, booking_ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    """Captured payments minus processed refunds per booking."""
    out: dict[uuid.UUID, int] = defaultdict(int)
    for start in range(0, len(booking_ids), 500):
        chunk = booking_ids[start : start + 500]
        for model, state, sign in ((Payment, "CAPTURED", 1), (Refund, "PROCESSED", -1)):
            rows = await db.execute(
                select(model.booking_id, func.sum(model.amount_paise))
                .where(model.booking_id.in_(chunk), model.status == state)
                .group_by(model.booking_id)
            )
            for booking_id, amount in rows.all():
                out[booking_id] += sign * int(amount or 0)
    return out
