"""Role-filtered admin global search and customer phone lookup."""

import re
from typing import Any

from sqlalchemy import case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import today_ist
from app.core.exceptions import AppError
from app.core.phone import to_e164
from app.core.search import like_pattern
from app.models import (
    AdminRoleSlug,
    AdminUser,
    Batch,
    Booking,
    BookingStatus,
    Customer,
    EnquiryLead,
    Trip,
)
from app.schemas.admin_search import (
    AdminSearchRequest,
    AdminSearchResponse,
    AdminSearchResultItem,
    CustomerActiveBatchBooking,
    CustomerLookupLoyalty,
    CustomerLookupRequest,
    CustomerLookupResponse,
)
from app.services.batch_access import is_batch_scoped
from app.services.customers import resolve_active_customer
from app.services.departures import ACTIVE_BOOKING_STATUSES
from app.services.loyalty import available_points, get_loyalty_config
from app.services.pauses import is_paused

_PER_KIND_LIMIT = 5
_NON_DIGITS_RE = re.compile(r"\D+")
_ACTIVE_ON_BATCH_STATUSES = {
    BookingStatus.RESERVED.value,
    BookingStatus.PAYMENT_PENDING.value,
    BookingStatus.CONFIRMED.value,
    BookingStatus.PARTIALLY_REFUNDED.value,
}


def _strip_phone_sql(column: Any) -> Any:
    """SQL-portable digit extractor for phones formatted with spaces, dashes, parens, or '+'."""
    expr = column
    for ch in (" ", "-", "(", ")", "+"):
        expr = func.replace(expr, ch, "")
    return expr


async def search_admin(
    db: AsyncSession,
    payload: AdminSearchRequest,
    *,
    admin: AdminUser,
) -> AdminSearchResponse:
    role = admin.role.slug
    is_super = role == AdminRoleSlug.SUPER_ADMIN.value
    is_ops = is_super or role == AdminRoleSlug.OPERATIONS_MANAGER.value
    is_finance = is_super or role == AdminRoleSlug.FINANCE_MANAGER.value
    is_leader = role == AdminRoleSlug.TREK_LEADER.value
    is_content = is_super or role == AdminRoleSlug.CONTENT_MANAGER.value

    pattern = like_pattern(payload.query)
    digits = _NON_DIGITS_RE.sub("", payload.query)
    phone_pattern = like_pattern(digits) if len(digits) >= 4 else None
    today = today_ist()
    results: list[AdminSearchResultItem] = []

    if is_ops or is_finance or is_leader:
        booking_clauses = [
            Booking.public_reference.ilike(pattern, escape="\\"),
            Booking.lead_name.ilike(pattern, escape="\\"),
            Booking.lead_email.ilike(pattern, escape="\\"),
            Booking.lead_phone.ilike(pattern, escape="\\"),
        ]
        if phone_pattern is not None:
            booking_clauses.append(
                _strip_phone_sql(Booking.lead_phone).like(phone_pattern, escape="\\")
            )
        stmt = (
            select(Booking, Batch, Trip)
            .join(Batch, Batch.id == Booking.batch_id)
            .join(Trip, Trip.id == Batch.trip_id)
            .where(or_(*booking_clauses))
            .order_by(Booking.created_at.desc())
            .limit(_PER_KIND_LIMIT)
        )
        if is_batch_scoped(admin):
            stmt = stmt.where(Batch.coordinator_admin_id == admin.id)
        for booking, batch, trip in (await db.execute(stmt)).all():
            results.append(
                AdminSearchResultItem(
                    kind="booking",
                    id=booking.id,
                    title=f"{booking.lead_name} ({booking.public_reference})",
                    subtitle=f"{trip.title} · {batch.batch_code} · {booking.status}",
                    tab="bookings",
                    batch_id=batch.id,
                    reference=booking.public_reference,
                )
            )

    if is_ops:
        lead_clauses = [
            EnquiryLead.full_name.ilike(pattern, escape="\\"),
            EnquiryLead.interested_trip_slug.ilike(pattern, escape="\\"),
            EnquiryLead.phone.ilike(pattern, escape="\\"),
        ]
        if phone_pattern is not None:
            lead_clauses.append(
                _strip_phone_sql(EnquiryLead.phone).like(phone_pattern, escape="\\")
            )
        lead_rows = (
            await db.execute(
                select(EnquiryLead)
                .where(or_(*lead_clauses))
                .order_by(EnquiryLead.created_at.desc())
                .limit(_PER_KIND_LIMIT)
            )
        ).scalars()
        for lead in lead_rows:
            parts = [lead.status, lead.lead_score]
            if lead.interested_trip_slug:
                parts.append(lead.interested_trip_slug)
            results.append(
                AdminSearchResultItem(
                    kind="lead",
                    id=lead.id,
                    title=lead.full_name,
                    subtitle=" · ".join(parts),
                    tab="leads",
                )
            )

    if is_ops or is_content:
        trip_rows = (
            await db.execute(
                select(Trip)
                .where(
                    or_(
                        Trip.title.ilike(pattern, escape="\\"),
                        Trip.slug.ilike(pattern, escape="\\"),
                        Trip.location_summary.ilike(pattern, escape="\\"),
                        Trip.region.ilike(pattern, escape="\\"),
                    )
                )
                .order_by(Trip.title.asc())
                .limit(_PER_KIND_LIMIT)
            )
        ).scalars()
        for trip in trip_rows:
            results.append(
                AdminSearchResultItem(
                    kind="trip",
                    id=trip.id,
                    title=trip.title,
                    subtitle=trip.location_summary,
                    tab="catalog",
                )
            )

    if is_ops or is_finance or is_leader:
        upcoming_first = case((Batch.end_date >= today, 0), else_=1)
        stmt = (
            select(Batch, Trip)
            .join(Trip, Trip.id == Batch.trip_id)
            .where(
                or_(
                    Batch.batch_code.ilike(pattern, escape="\\"),
                    Trip.title.ilike(pattern, escape="\\"),
                )
            )
            .order_by(upcoming_first.asc(), Batch.start_date.asc(), Batch.batch_code.asc())
            .limit(_PER_KIND_LIMIT)
        )
        if is_batch_scoped(admin):
            stmt = stmt.where(Batch.coordinator_admin_id == admin.id)
        for batch, trip in (await db.execute(stmt)).all():
            results.append(
                AdminSearchResultItem(
                    kind="batch",
                    id=batch.id,
                    title=f"{trip.title} · {batch.batch_code}",
                    subtitle=f"{batch.start_date} – {batch.end_date} · {batch.status}",
                    tab="departures",
                    batch_id=batch.id,
                    reference=batch.batch_code,
                )
            )

    if is_super:
        staff_rows = (
            await db.execute(
                select(AdminUser)
                .options(selectinload(AdminUser.role))
                .where(
                    or_(
                        AdminUser.full_name.ilike(pattern, escape="\\"),
                        AdminUser.email.ilike(pattern, escape="\\"),
                    )
                )
                .order_by(AdminUser.full_name.asc())
                .limit(_PER_KIND_LIMIT)
            )
        ).scalars()
        for user in staff_rows:
            role_name = user.role.name if user.role else ""
            results.append(
                AdminSearchResultItem(
                    kind="staff",
                    id=user.id,
                    title=user.full_name,
                    subtitle=f"{role_name} · {user.email}" if role_name else user.email,
                    tab="team",
                )
            )

    return AdminSearchResponse(results=results)


async def lookup_customer_by_phone(
    db: AsyncSession,
    payload: CustomerLookupRequest,
) -> CustomerLookupResponse:
    e164 = to_e164(payload.phone)
    if e164 is None:
        raise AppError("Enter a valid phone number.", status_code=422, code="invalid_phone")

    digits = _NON_DIGITS_RE.sub("", e164)
    last4 = digits[-4:]
    candidates = list(
        (
            await db.execute(
                select(Booking, Batch, Trip)
                .join(Batch, Batch.id == Booking.batch_id)
                .join(Trip, Trip.id == Batch.trip_id)
                .where(_strip_phone_sql(Booking.lead_phone).like(f"%{last4}"))
                .order_by(Booking.created_at.desc())
            )
        ).all()
    )
    matches = [row for row in candidates if to_e164(row[0].lead_phone) == e164]
    if not matches:
        return CustomerLookupResponse(found=False)

    newest_booking, _newest_batch, newest_trip = matches[0]
    today = today_ist()
    trips_count = sum(
        1
        for booking, batch, _ in matches
        if booking.status in ACTIVE_BOOKING_STATUSES and batch.end_date < today
    )
    active_on_batch: list[CustomerActiveBatchBooking] = []
    if payload.batch_id is not None:
        active_on_batch = [
            CustomerActiveBatchBooking(
                id=booking.id,
                public_reference=booking.public_reference,
                seat_count=booking.seat_count,
                status=booking.status,
            )
            for booking, _batch, _ in matches
            if booking.batch_id == payload.batch_id and booking.status in _ACTIVE_ON_BATCH_STATUSES
        ]

    loyalty: CustomerLookupLoyalty | None = None
    config = await get_loyalty_config(db)
    if (
        config.enabled
        and config.inr_per_point > 0
        and not await is_paused(db, "loyalty_paused")
    ):
        customer = await db.scalar(select(Customer).where(Customer.phone == e164))
        if customer is not None:
            customer = await resolve_active_customer(db, customer)
            points = await available_points(db, [customer.id], config)
            if points > 0:
                loyalty = CustomerLookupLoyalty(
                    points=points,
                    inr_per_point=config.inr_per_point,
                    min_redeem_points=config.min_redeem_points,
                    max_redeem_percent=config.max_redeem_percent,
                )

    return CustomerLookupResponse(
        found=True,
        name=newest_booking.lead_name,
        email=newest_booking.lead_email,
        last_pickup_point=newest_booking.package_pickup_location or newest_booking.pickup_point,
        trips_count=trips_count,
        bookings_count=len(matches),
        last_trip_title=newest_trip.title,
        active_on_batch=active_on_batch,
        loyalty=loyalty,
    )
