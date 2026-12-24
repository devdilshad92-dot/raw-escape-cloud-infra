"""SQL-aggregated analytics, saved reports, and Excel export.

All date grouping uses India Standard Time (Asia/Kolkata). Money totals come strictly from
CAPTURED payments and PROCESSED refunds. Queries execute aggregations in SQL on both
PostgreSQL and SQLite without loading whole tables into Python.
"""

import io
import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

import openpyxl
from openpyxl.styles import Font, PatternFill
from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import BUSINESS_TZ, today_ist
from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.core.permissions import has_capability
from app.models import (
    AdminRoleSlug,
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    BookingStatus,
    EnquiryLead,
    LeadStatus,
    Payment,
    Refund,
    SavedReport,
    StaffCapability,
    Trip,
)
from app.schemas.analytics_automation import (
    AnalyticsBookingSourceRow,
    AnalyticsCompare,
    AnalyticsGranularity,
    AnalyticsLeadSourceRow,
    AnalyticsOccupancyRow,
    AnalyticsResponse,
    AnalyticsSeriesPoint,
    AnalyticsSummary,
    AnalyticsTopTripRow,
    SavedReportConfig,
    SavedReportCreateRequest,
    SavedReportResponse,
)
from app.services.attribution import get_attribution
from app.services.booking_exports import sanitize_excel_cell

MAX_RANGE_DAYS = 366
DAILY_MAX_DAYS = 62
MAX_SAVED_REPORTS = 20

_ACTIVE_BOOKING_STATUSES = (
    BookingStatus.CONFIRMED.value,
    BookingStatus.COMPLETED.value,
    BookingStatus.PARTIALLY_REFUNDED.value,
)
_CANCELLED_STATUSES = (
    BookingStatus.CANCELLED.value,
    BookingStatus.REFUNDED.value,
)
_RATE_BASE_STATUSES = _ACTIVE_BOOKING_STATUSES + _CANCELLED_STATUSES


def can_see_analytics_money(admin: AdminUser) -> bool:
    """True for super_admin, finance_manager, or staff granted can_manage_expenses."""
    return has_capability(
        admin,
        StaffCapability.MANAGE_EXPENSES,
        {AdminRoleSlug.SUPER_ADMIN, AdminRoleSlug.FINANCE_MANAGER},
    )


def _ist_bounds(from_date: date, to_date: date) -> tuple[datetime, datetime]:
    """Return [start_utc, end_utc) matching IST calendar days [from_date, to_date]."""
    start_at = datetime(
        from_date.year, from_date.month, from_date.day, tzinfo=BUSINESS_TZ
    ).astimezone(UTC)
    next_day = to_date + timedelta(days=1)
    end_at = datetime(next_day.year, next_day.month, next_day.day, tzinfo=BUSINESS_TZ).astimezone(
        UTC
    )
    return start_at, end_at


def _ist_bucket_expr(column: Any, dialect_name: str, granularity: AnalyticsGranularity) -> Any:
    """Return a SQL expression yielding 'YYYY-MM-DD' or 'YYYY-MM' in IST."""
    if dialect_name == "postgresql":
        fmt = "YYYY-MM-DD" if granularity == "day" else "YYYY-MM"
        return func.to_char(func.timezone("Asia/Kolkata", column), fmt)
    fmt = "%Y-%m-%d" if granularity == "day" else "%Y-%m"
    return func.strftime(fmt, func.datetime(column, "+5 hours", "+30 minutes"))


def _date_month_expr(column: Any, dialect_name: str) -> Any:
    """Return 'YYYY-MM' for a Date column."""
    if dialect_name == "postgresql":
        return func.to_char(column, "YYYY-MM")
    return func.strftime("%Y-%m", column)


def _pct(part: int, base: int) -> float | None:
    if base <= 0:
        return None
    return round((part / base) * 100.0, 1)


def _average_paise(total_inr: int, count: int) -> int:
    return round(total_inr * 100 / count) if count > 0 else 0


def _buckets_for_range(
    from_date: date, to_date: date, granularity: AnalyticsGranularity
) -> list[tuple[str, str]]:
    """Pre-populate contiguous buckets so groups with zero rows still return zeros."""
    buckets: list[tuple[str, str]] = []
    if granularity == "day":
        cur = from_date
        while cur <= to_date:
            key = cur.isoformat()
            buckets.append((key, cur.strftime("%d %b")))
            cur += timedelta(days=1)
    else:
        cur = date(from_date.year, from_date.month, 1)
        end = date(to_date.year, to_date.month, 1)
        while cur <= end:
            key = cur.strftime("%Y-%m")
            buckets.append((key, cur.strftime("%b %Y")))
            cur = (
                date(cur.year + 1, 1, 1)
                if cur.month == 12
                else date(cur.year, cur.month + 1, 1)
            )
    return buckets


def resolve_range(from_date: date | None, to_date: date | None) -> tuple[date, date]:
    today = today_ist()
    end = to_date or today
    start = from_date or (end - timedelta(days=29))
    if end < start:
        raise AppError("to date must be on or after from date.", status_code=422)
    if start.year < 2000 or end.year > 2100:
        raise AppError("Choose dates between 2000 and 2100.", status_code=422)
    span = (end - start).days + 1
    if span > MAX_RANGE_DAYS:
        raise AppError(f"Date range cannot exceed {MAX_RANGE_DAYS} days.", status_code=422)
    return start, end


async def _compute_period_summary(
    db: AsyncSession,
    *,
    start_at: datetime,
    end_at: datetime,
    money_visible: bool,
) -> AnalyticsSummary:
    # Active & cancelled bookings created in range
    booking_row = (
        await db.execute(
            select(
                func.coalesce(
                    func.sum(case((Booking.status.in_(_ACTIVE_BOOKING_STATUSES), 1), else_=0)), 0
                ),
                func.coalesce(
                    func.sum(
                        case(
                            (Booking.status.in_(_ACTIVE_BOOKING_STATUSES), Booking.seat_count),
                            else_=0,
                        )
                    ),
                    0,
                ),
                func.coalesce(
                    func.sum(case((Booking.status.in_(_CANCELLED_STATUSES), 1), else_=0)), 0
                ),
                func.coalesce(
                    func.sum(case((Booking.status.in_(_RATE_BASE_STATUSES), 1), else_=0)), 0
                ),
                func.coalesce(
                    func.sum(
                        case(
                            (
                                Booking.status.in_(_ACTIVE_BOOKING_STATUSES),
                                Booking.total_amount_inr,
                            ),
                            else_=0,
                        )
                    ),
                    0,
                ),
            ).where(Booking.created_at >= start_at, Booking.created_at < end_at)
        )
    ).one()
    bookings_count = int(booking_row[0] or 0)
    seats_count = int(booking_row[1] or 0)
    cancelled_count = int(booking_row[2] or 0)
    rate_base = int(booking_row[3] or 0)
    booked_value_inr = int(booking_row[4] or 0)

    # Repeat customer share among customers with an active booking in the period
    period_customers_subq = (
        select(Booking.customer_id.label("customer_id"))
        .where(
            Booking.customer_id.is_not(None),
            Booking.status.in_(_ACTIVE_BOOKING_STATUSES),
            Booking.created_at >= start_at,
            Booking.created_at < end_at,
        )
        .distinct()
        .subquery()
    )
    lifetime_counts_subq = (
        select(
            Booking.customer_id.label("customer_id"),
            func.count(Booking.id).label("cnt"),
        )
        .where(
            Booking.customer_id.is_not(None),
            Booking.status.in_(_ACTIVE_BOOKING_STATUSES),
        )
        .group_by(Booking.customer_id)
        .subquery()
    )
    cust_row = (
        await db.execute(
            select(
                func.count(period_customers_subq.c.customer_id),
                func.coalesce(
                    func.sum(case((lifetime_counts_subq.c.cnt >= 2, 1), else_=0)),
                    0,
                ),
            ).join(
                lifetime_counts_subq,
                lifetime_counts_subq.c.customer_id == period_customers_subq.c.customer_id,
            )
        )
    ).one()
    unique_customers = int(cust_row[0] or 0)
    repeat_customers = int(cust_row[1] or 0)

    # Leads total & converted
    lead_row = (
        await db.execute(
            select(
                func.count(EnquiryLead.id),
                func.coalesce(
                    func.sum(
                        case((EnquiryLead.status == LeadStatus.CONVERTED.value, 1), else_=0)
                    ),
                    0,
                ),
            ).where(EnquiryLead.created_at >= start_at, EnquiryLead.created_at < end_at)
        )
    ).one()
    leads_total = int(lead_row[0] or 0)
    leads_converted = int(lead_row[1] or 0)

    collections_paise: int | None = None
    refunds_paise: int | None = None
    net_paise: int | None = None
    avg_booking_paise: int | None = None
    if money_visible:
        collections_paise = int(
            await db.scalar(
                select(func.coalesce(func.sum(Payment.amount_paise), 0)).where(
                    Payment.status == "CAPTURED",
                    Payment.captured_at.is_not(None),
                    Payment.captured_at >= start_at,
                    Payment.captured_at < end_at,
                )
            )
            or 0
        )
        refunds_paise = int(
            await db.scalar(
                select(func.coalesce(func.sum(Refund.amount_paise), 0)).where(
                    Refund.status == "PROCESSED",
                    Refund.processed_at.is_not(None),
                    Refund.processed_at >= start_at,
                    Refund.processed_at < end_at,
                )
            )
            or 0
        )
        net_paise = collections_paise - refunds_paise
        # What a booking is worth, not cash received: balances for older bookings would skew it.
        avg_booking_paise = _average_paise(booked_value_inr, bookings_count)

    return AnalyticsSummary(
        bookings=bookings_count,
        seats=seats_count,
        cancelled_bookings=cancelled_count,
        cancellation_rate_pct=_pct(cancelled_count, rate_base),
        unique_customers=unique_customers,
        repeat_customers=repeat_customers,
        repeat_customer_share_pct=_pct(repeat_customers, unique_customers),
        leads_total=leads_total,
        leads_converted=leads_converted,
        lead_conversion_pct=_pct(leads_converted, leads_total),
        collections_paise=collections_paise,
        refunds_paise=refunds_paise,
        net_collections_paise=net_paise,
        avg_booking_value_paise=avg_booking_paise,
    )


async def get_analytics(
    db: AsyncSession,
    *,
    admin: AdminUser,
    from_date: date | None = None,
    to_date: date | None = None,
    compare: AnalyticsCompare = "previous",
) -> AnalyticsResponse:
    start_date, end_date = resolve_range(from_date, to_date)
    span_days = (end_date - start_date).days + 1
    granularity: AnalyticsGranularity = "day" if span_days <= DAILY_MAX_DAYS else "month"
    money_visible = can_see_analytics_money(admin)
    dialect_name = db.get_bind().dialect.name

    start_at, end_at = _ist_bounds(start_date, end_date)
    summary = await _compute_period_summary(
        db, start_at=start_at, end_at=end_at, money_visible=money_visible
    )

    prev_from: date | None = None
    prev_to: date | None = None
    previous_summary: AnalyticsSummary | None = None
    if compare == "previous":
        prev_to = start_date - timedelta(days=1)
        prev_from = prev_to - timedelta(days=span_days - 1)
        prev_start_at, prev_end_at = _ist_bounds(prev_from, prev_to)
        previous_summary = await _compute_period_summary(
            db, start_at=prev_start_at, end_at=prev_end_at, money_visible=money_visible
        )

    # Time series buckets
    bk_bucket = _ist_bucket_expr(Booking.created_at, dialect_name, granularity)
    bk_rows = (
        await db.execute(
            select(
                bk_bucket.label("bucket"),
                func.count(Booking.id).label("bookings"),
                func.coalesce(func.sum(Booking.seat_count), 0).label("seats"),
                func.coalesce(func.sum(Booking.total_amount_inr), 0).label("value_inr"),
            )
            .where(
                Booking.status.in_(_ACTIVE_BOOKING_STATUSES),
                Booking.created_at >= start_at,
                Booking.created_at < end_at,
            )
            .group_by(bk_bucket)
        )
    ).all()
    bk_by_bucket = {
        str(r.bucket): (int(r.bookings or 0), int(r.seats or 0), int(r.value_inr or 0))
        for r in bk_rows
    }

    pay_by_bucket: dict[str, int] = {}
    ref_by_bucket: dict[str, int] = {}
    if money_visible:
        pay_bucket = _ist_bucket_expr(Payment.captured_at, dialect_name, granularity)
        pay_rows = (
            await db.execute(
                select(
                    pay_bucket.label("bucket"),
                    func.coalesce(func.sum(Payment.amount_paise), 0).label("amount"),
                )
                .where(
                    Payment.status == "CAPTURED",
                    Payment.captured_at.is_not(None),
                    Payment.captured_at >= start_at,
                    Payment.captured_at < end_at,
                )
                .group_by(pay_bucket)
            )
        ).all()
        pay_by_bucket = {str(r.bucket): int(r.amount or 0) for r in pay_rows}

        ref_bucket = _ist_bucket_expr(Refund.processed_at, dialect_name, granularity)
        ref_rows = (
            await db.execute(
                select(
                    ref_bucket.label("bucket"),
                    func.coalesce(func.sum(Refund.amount_paise), 0).label("amount"),
                )
                .where(
                    Refund.status == "PROCESSED",
                    Refund.processed_at.is_not(None),
                    Refund.processed_at >= start_at,
                    Refund.processed_at < end_at,
                )
                .group_by(ref_bucket)
            )
        ).all()
        ref_by_bucket = {str(r.bucket): int(r.amount or 0) for r in ref_rows}

    series: list[AnalyticsSeriesPoint] = []
    for bucket_key, bucket_label in _buckets_for_range(start_date, end_date, granularity):
        b_cnt, s_cnt, value_inr = bk_by_bucket.get(bucket_key, (0, 0, 0))
        if money_visible:
            c_val = pay_by_bucket.get(bucket_key, 0)
            r_val = ref_by_bucket.get(bucket_key, 0)
            n_val = c_val - r_val
            avg_val = _average_paise(value_inr, b_cnt)
            series.append(
                AnalyticsSeriesPoint(
                    bucket=bucket_key,
                    label=bucket_label,
                    bookings=b_cnt,
                    seats=s_cnt,
                    collections_paise=c_val,
                    refunds_paise=r_val,
                    net_collections_paise=n_val,
                    avg_booking_value_paise=avg_val,
                )
            )
        else:
            series.append(
                AnalyticsSeriesPoint(
                    bucket=bucket_key,
                    label=bucket_label,
                    bookings=b_cnt,
                    seats=s_cnt,
                )
            )

    # Booking sources
    src_rows = (
        await db.execute(
            select(
                Booking.booking_source,
                func.count(Booking.id).label("bookings"),
                func.coalesce(func.sum(Booking.seat_count), 0).label("seats"),
            )
            .where(
                Booking.status.in_(_ACTIVE_BOOKING_STATUSES),
                Booking.created_at >= start_at,
                Booking.created_at < end_at,
            )
            .group_by(Booking.booking_source)
            .order_by(func.count(Booking.id).desc())
        )
    ).all()
    sources = [
        AnalyticsBookingSourceRow(
            source=str(r[0]),
            bookings=int(r[1] or 0),
            seats=int(r[2] or 0),
            share_pct=_pct(int(r[1] or 0), summary.bookings),
        )
        for r in src_rows
    ]

    # Leads by source
    lead_src_rows = (
        await db.execute(
            select(
                EnquiryLead.source_channel,
                func.count(EnquiryLead.id).label("total"),
                func.coalesce(
                    func.sum(
                        case((EnquiryLead.status == LeadStatus.CONVERTED.value, 1), else_=0)
                    ),
                    0,
                ).label("converted"),
            )
            .where(EnquiryLead.created_at >= start_at, EnquiryLead.created_at < end_at)
            .group_by(EnquiryLead.source_channel)
            .order_by(func.count(EnquiryLead.id).desc())
        )
    ).all()
    leads_by_source = [
        AnalyticsLeadSourceRow(
            source=str(r[0]),
            total=int(r[1] or 0),
            converted=int(r[2] or 0),
            conversion_pct=_pct(int(r[2] or 0), int(r[1] or 0)),
        )
        for r in lead_src_rows
    ]

    # Occupancy per trip and departure month (batches starting in [start_date, end_date])
    dep_month = _date_month_expr(Batch.start_date, dialect_name)
    occ_rows = (
        await db.execute(
            select(
                Trip.id,
                Trip.title,
                dep_month.label("month"),
                func.coalesce(func.sum(Batch.booked_seats), 0).label("booked"),
                func.coalesce(func.sum(Batch.total_seats), 0).label("capacity"),
            )
            .join(Trip, Trip.id == Batch.trip_id)
            .where(
                Batch.start_date >= start_date,
                Batch.start_date <= end_date,
                Batch.status != "CANCELLED",
            )
            .group_by(Trip.id, Trip.title, dep_month)
            .order_by(dep_month.asc(), Trip.title.asc())
        )
    ).all()
    occupancy = [
        AnalyticsOccupancyRow(
            trip_id=r[0],
            trip_title=str(r[1]),
            month=str(r[2]),
            booked_seats=int(r[3] or 0),
            total_seats=int(r[4] or 0),
            occupancy_pct=_pct(int(r[3] or 0), int(r[4] or 0)),
        )
        for r in occ_rows
    ]

    # Top trips (bookings & seats, plus net revenue when money is visible)
    trip_bk_rows = (
        await db.execute(
            select(
                Trip.id,
                Trip.title,
                func.count(Booking.id).label("bookings"),
                func.coalesce(func.sum(Booking.seat_count), 0).label("seats"),
            )
            .join(Batch, Batch.id == Booking.batch_id)
            .join(Trip, Trip.id == Batch.trip_id)
            .where(
                Booking.status.in_(_ACTIVE_BOOKING_STATUSES),
                Booking.created_at >= start_at,
                Booking.created_at < end_at,
            )
            .group_by(Trip.id, Trip.title)
        )
    ).all()

    trip_net_map: dict[uuid.UUID, int] = {}
    if money_visible:
        tp_pay = (
            await db.execute(
                select(
                    Batch.trip_id,
                    func.coalesce(func.sum(Payment.amount_paise), 0),
                )
                .join(Booking, Booking.id == Payment.booking_id)
                .join(Batch, Batch.id == Booking.batch_id)
                .where(
                    Payment.status == "CAPTURED",
                    Payment.captured_at.is_not(None),
                    Payment.captured_at >= start_at,
                    Payment.captured_at < end_at,
                )
                .group_by(Batch.trip_id)
            )
        ).all()
        for tid, amt in tp_pay:
            trip_net_map[tid] = trip_net_map.get(tid, 0) + int(amt or 0)

        tp_ref = (
            await db.execute(
                select(
                    Batch.trip_id,
                    func.coalesce(func.sum(Refund.amount_paise), 0),
                )
                .join(Booking, Booking.id == Refund.booking_id)
                .join(Batch, Batch.id == Booking.batch_id)
                .where(
                    Refund.status == "PROCESSED",
                    Refund.processed_at.is_not(None),
                    Refund.processed_at >= start_at,
                    Refund.processed_at < end_at,
                )
                .group_by(Batch.trip_id)
            )
        ).all()
        for tid, amt in tp_ref:
            trip_net_map[tid] = trip_net_map.get(tid, 0) - int(amt or 0)

    top_trips_raw = [
        AnalyticsTopTripRow(
            trip_id=r[0],
            trip_title=str(r[1]),
            bookings=int(r[2] or 0),
            seats=int(r[3] or 0),
            net_collections_paise=trip_net_map.get(r[0], 0) if money_visible else None,
        )
        for r in trip_bk_rows
    ]
    # Trips whose only movement was a balance or a refund still belong in a money ranking.
    missing_ids = set(trip_net_map) - {row.trip_id for row in top_trips_raw}
    if missing_ids:
        for tid, title in (
            await db.execute(select(Trip.id, Trip.title).where(Trip.id.in_(missing_ids)))
        ).all():
            top_trips_raw.append(
                AnalyticsTopTripRow(
                    trip_id=tid, trip_title=str(title), net_collections_paise=trip_net_map[tid]
                )
            )
    if money_visible:
        top_trips_raw.sort(
            key=lambda row: (row.net_collections_paise or 0, row.seats, row.bookings),
            reverse=True,
        )
    else:
        top_trips_raw.sort(key=lambda row: (row.seats, row.bookings), reverse=True)
    top_trips = top_trips_raw[:10]

    return AnalyticsResponse(
        from_date=start_date,
        to_date=end_date,
        compare=compare,
        granularity=granularity,
        money_visible=money_visible,
        summary=summary,
        previous_from_date=prev_from,
        previous_to_date=prev_to,
        previous=previous_summary,
        series=series,
        sources=sources,
        leads_by_source=leads_by_source,
        occupancy=occupancy,
        top_trips=top_trips,
        attribution=await get_attribution(
            db,
            start_at=start_at,
            end_at=end_at,
            from_date=start_date,
            to_date=end_date,
            money_visible=money_visible,
        ),
    )


# --- Saved reports (own only, max 20) ---


def _report_response(row: SavedReport) -> SavedReportResponse:
    return SavedReportResponse(
        id=row.id,
        admin_id=row.admin_id,
        name=row.name,
        config=SavedReportConfig.model_validate(row.config or {}),
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


async def list_saved_reports(db: AsyncSession, *, admin: AdminUser) -> list[SavedReportResponse]:
    rows = (
        await db.execute(
            select(SavedReport)
            .where(SavedReport.admin_id == admin.id)
            .order_by(SavedReport.created_at.desc())
        )
    ).scalars().all()
    return [_report_response(r) for r in rows]


async def create_saved_report(
    db: AsyncSession,
    payload: SavedReportCreateRequest,
    *,
    admin: AdminUser,
) -> SavedReportResponse:
    count = int(
        await db.scalar(
            select(func.count(SavedReport.id)).where(SavedReport.admin_id == admin.id)
        )
        or 0
    )
    if count >= MAX_SAVED_REPORTS:
        raise ConflictError(f"You can save at most {MAX_SAVED_REPORTS} reports.")

    row = SavedReport(
        admin_id=admin.id,
        name=payload.name,
        config=payload.config.model_dump(mode="json", by_alias=False),
    )
    db.add(row)
    await db.flush()
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="analytics.report_saved",
            resource_type="saved_report",
            resource_id=str(row.id),
            details={"name": row.name},
        )
    )
    await db.commit()
    await db.refresh(row)
    return _report_response(row)


async def delete_saved_report(
    db: AsyncSession,
    report_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> None:
    row = (
        await db.execute(
            select(SavedReport).where(
                SavedReport.id == report_id,
                SavedReport.admin_id == admin.id,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Saved report was not found.")
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="analytics.report_deleted",
            resource_type="saved_report",
            resource_id=str(row.id),
            details={"name": row.name},
        )
    )
    await db.delete(row)
    await db.commit()


# --- Excel export ---


def build_analytics_xlsx(report: AnalyticsResponse) -> bytes:
    """Export analytics summary, series, sources, leads, occupancy, and top trips to .xlsx."""
    wb = openpyxl.Workbook()
    header_fill = PatternFill(start_color="143326", end_color="143326", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True)

    def _style_header(ws: Any, row_idx: int) -> None:
        for cell in ws[row_idx]:
            cell.fill = header_fill
            cell.font = header_font

    # Sheet 1: Summary
    ws_sum = wb.active
    assert ws_sum is not None
    ws_sum.title = "Summary"
    ws_sum.append(["Metric", "Current", "Previous" if report.previous else "N/A"])
    _style_header(ws_sum, 1)
    ws_sum.append(["Period", f"{report.from_date} to {report.to_date}", (
        f"{report.previous_from_date} to {report.previous_to_date}" if report.previous else ""
    )])
    prev = report.previous
    ws_sum.append(["Bookings", report.summary.bookings, prev.bookings if prev else ""])
    ws_sum.append(["Seats", report.summary.seats, prev.seats if prev else ""])
    cur_cancel = report.summary.cancellation_rate_pct
    prev_cancel = prev.cancellation_rate_pct if prev else None
    ws_sum.append([
        "Cancellation Rate (%)",
        cur_cancel if cur_cancel is not None else "",
        prev_cancel if prev_cancel is not None else "",
    ])
    cur_rep = report.summary.repeat_customer_share_pct
    prev_rep = prev.repeat_customer_share_pct if prev else None
    ws_sum.append([
        "Repeat Customer Share (%)",
        cur_rep if cur_rep is not None else "",
        prev_rep if prev_rep is not None else "",
    ])
    ws_sum.append(["Leads Total", report.summary.leads_total, prev.leads_total if prev else ""])
    ws_sum.append([
        "Leads Converted",
        report.summary.leads_converted,
        prev.leads_converted if prev else "",
    ])
    if report.money_visible:
        ws_sum.append([
            "Gross Collections (INR)",
            (report.summary.collections_paise or 0) / 100,
            (report.previous.collections_paise or 0) / 100 if report.previous else "",
        ])
        ws_sum.append([
            "Refunds (INR)",
            (report.summary.refunds_paise or 0) / 100,
            (report.previous.refunds_paise or 0) / 100 if report.previous else "",
        ])
        ws_sum.append([
            "Net Collections (INR)",
            (report.summary.net_collections_paise or 0) / 100,
            (report.previous.net_collections_paise or 0) / 100 if report.previous else "",
        ])
        ws_sum.append([
            "Avg Booking Value (INR)",
            (report.summary.avg_booking_value_paise or 0) / 100,
            (report.previous.avg_booking_value_paise or 0) / 100 if report.previous else "",
        ])

    # Sheet 2: Time series
    ws_ser = wb.create_sheet("Series")
    headers = ["Period", "Bookings", "Seats"]
    if report.money_visible:
        headers.extend([
            "Collections (INR)",
            "Refunds (INR)",
            "Net Collections (INR)",
            "Avg Value (INR)",
        ])
    ws_ser.append(headers)
    _style_header(ws_ser, 1)
    for p in report.series:
        row: list[Any] = [p.bucket, p.bookings, p.seats]
        if report.money_visible:
            row.extend([
                (p.collections_paise or 0) / 100,
                (p.refunds_paise or 0) / 100,
                (p.net_collections_paise or 0) / 100,
                (p.avg_booking_value_paise or 0) / 100,
            ])
        ws_ser.append(row)

    # Sheet 3: Sources
    ws_src = wb.create_sheet("Sources")
    ws_src.append(["Booking Source", "Bookings", "Seats", "Share (%)"])
    _style_header(ws_src, 1)
    for s in report.sources:
        ws_src.append([sanitize_excel_cell(s.source), s.bookings, s.seats, s.share_pct])

    # Sheet 4: Leads
    ws_ld = wb.create_sheet("Leads")
    ws_ld.append(["Lead Source", "Total", "Converted", "Conversion (%)"])
    _style_header(ws_ld, 1)
    for ld in report.leads_by_source:
        ws_ld.append([sanitize_excel_cell(ld.source), ld.total, ld.converted, ld.conversion_pct])

    if report.attribution is not None:
        att = report.attribution
        ws_att = wb.create_sheet("Enquiry to revenue")
        att_headers = [
            "First contact", "Enquiries", "People", "Opened brochure", "Quoted", "Quote opened",
            "Quote accepted", "Booked", "Seats",
        ]
        if report.money_visible:
            att_headers.append("Net Collections (INR)")
        ws_att.append(att_headers)
        _style_header(ws_att, 1)
        for a in att.rows:
            att_row: list[Any] = [
                sanitize_excel_cell(a.source), a.enquiries, a.people, a.brochure_opened,
                a.quoted, a.quote_opened, a.quote_accepted, a.booked, a.seats,
            ]
            if report.money_visible:
                att_row.append((a.net_collections_paise or 0) / 100)
            ws_att.append(att_row)
        unknown_row: list[Any] = [
            "Unknown origin (no enquiry)", "", "", "", "", "", "", att.unknown_bookings,
            att.unknown_seats,
        ]
        if report.money_visible:
            unknown_row.append((att.unknown_net_collections_paise or 0) / 100)
        ws_att.append(unknown_row)
        ws_att.append([])
        ws_att.append([
            f"Bookings are credited to an enquiry made up to {att.window_days} days earlier."
        ])

    # Sheet 5: Occupancy
    ws_occ = wb.create_sheet("Occupancy")
    ws_occ.append(["Trip", "Departure Month", "Booked Seats", "Capacity", "Occupancy (%)"])
    _style_header(ws_occ, 1)
    for o in report.occupancy:
        ws_occ.append([
            sanitize_excel_cell(o.trip_title),
            o.month,
            o.booked_seats,
            o.total_seats,
            o.occupancy_pct,
        ])

    # Sheet 6: Top Trips
    ws_top = wb.create_sheet("Top Trips")
    top_headers = ["Trip", "Bookings", "Seats"]
    if report.money_visible:
        top_headers.append("Net Collections (INR)")
    ws_top.append(top_headers)
    _style_header(ws_top, 1)
    for t in report.top_trips:
        trow: list[Any] = [sanitize_excel_cell(t.trip_title), t.bookings, t.seats]
        if report.money_visible:
            trow.append((t.net_collections_paise or 0) / 100)
        ws_top.append(trow)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
