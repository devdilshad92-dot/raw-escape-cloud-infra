"""The figures the owner looks at first each morning. Days and months follow IST."""

from datetime import UTC, datetime, time, timedelta

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import BUSINESS_TZ, today_ist
from app.models import (
    AdminUser,
    Batch,
    Booking,
    BookingStatus,
    EnquiryLead,
    LeadStatus,
    Payment,
    Quotation,
    QuotationStatus,
    Refund,
)
from app.schemas.insights import TodayGroupPipeline, TodayMoney, TodaySnapshot
from app.services.analytics import can_see_analytics_money

OCCUPANCY_DAYS = 30
# Public checkout takes up to 20 people, so anything larger is sold by the team.
GROUP_MIN_PEOPLE = 21

_TRAVELLING = (
    BookingStatus.CONFIRMED.value,
    BookingStatus.COMPLETED.value,
    BookingStatus.PARTIALLY_REFUNDED.value,
)
_OPEN_LEADS = (
    LeadStatus.NEW.value,
    LeadStatus.CONTACTED.value,
    LeadStatus.QUALIFIED.value,
    LeadStatus.QUOTED.value,
)


async def today_snapshot(db: AsyncSession, *, admin: AdminUser) -> TodaySnapshot:
    today = today_ist()
    day_start = datetime.combine(today, time.min, tzinfo=BUSINESS_TZ).astimezone(UTC)
    day_end = day_start + timedelta(days=1)
    month_start = datetime.combine(today.replace(day=1), time.min, tzinfo=BUSINESS_TZ).astimezone(
        UTC
    )

    bookings, seats = (
        await db.execute(
            select(func.count(Booking.id), func.coalesce(func.sum(Booking.seat_count), 0)).where(
                Booking.status.in_(_TRAVELLING),
                Booking.confirmed_at >= day_start,
                Booking.confirmed_at < day_end,
            )
        )
    ).one()
    # Cancelled departures and seats kept off sale are not capacity.
    departures, booked, capacity = (
        await db.execute(
            select(
                func.count(Batch.id),
                func.coalesce(func.sum(Batch.booked_seats), 0),
                func.coalesce(func.sum(Batch.total_seats - Batch.blocked_seats), 0),
            ).where(
                Batch.start_date >= today,
                Batch.start_date <= today + timedelta(days=OCCUPANCY_DAYS),
                Batch.status != "CANCELLED",
            )
        )
    ).one()
    owing, due = (
        await db.execute(
            select(
                func.count(Booking.id), func.coalesce(func.sum(Booking.balance_due_inr), 0)
            ).where(Booking.status.in_(_TRAVELLING), Booking.balance_due_inr > 0)
        )
    ).one()

    money = None
    if can_see_analytics_money(admin):

        async def total(model, status: str, moment, since: datetime) -> int:
            return int(
                await db.scalar(
                    select(func.coalesce(func.sum(model.amount_paise), 0)).where(
                        model.status == status, moment >= since, moment < day_end
                    )
                )
                or 0
            )

        money = TodayMoney(
            collected_today_paise=await total(Payment, "CAPTURED", Payment.captured_at, day_start),
            refunded_today_paise=await total(Refund, "PROCESSED", Refund.processed_at, day_start),
            collected_month_paise=await total(
                Payment, "CAPTURED", Payment.captured_at, month_start
            ),
            refunded_month_paise=await total(Refund, "PROCESSED", Refund.processed_at, month_start),
        )

    is_group = or_(
        EnquiryLead.organization.is_not(None),
        EnquiryLead.organization_id.is_not(None),
        EnquiryLead.headcount >= GROUP_MIN_PEOPLE,
    )
    enquiries, people = (
        await db.execute(
            select(
                func.count(EnquiryLead.id), func.coalesce(func.sum(EnquiryLead.headcount), 0)
            ).where(is_group, EnquiryLead.status.in_(_OPEN_LEADS))
        )
    ).one()
    quotes, quote_value = (
        await db.execute(
            select(func.count(Quotation.id), func.coalesce(func.sum(Quotation.total_inr), 0)).where(
                Quotation.status == QuotationStatus.SENT.value,
                Quotation.valid_until >= today,
                or_(
                    Quotation.organization_id.is_not(None),
                    Quotation.seat_count >= GROUP_MIN_PEOPLE,
                ),
            )
        )
    ).one()
    return TodaySnapshot(
        date=today,
        confirmed_bookings=int(bookings),
        confirmed_seats=int(seats),
        occupancy_days=OCCUPANCY_DAYS,
        departures=int(departures),
        booked_seats=int(booked),
        capacity=int(capacity),
        balance_due_inr=int(due),
        bookings_owing=int(owing),
        groups=TodayGroupPipeline(
            open_enquiries=int(enquiries),
            people=int(people),
            quotes_waiting=int(quotes),
            quotes_value_inr=int(quote_value),
        ),
        money=money,
    )
