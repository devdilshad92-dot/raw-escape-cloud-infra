"""Customer profiles, automatic booking linking, search, lifetime value, and safe merging."""

import json
import re
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import String, case, cast, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictError, NotFoundError
from app.core.phone import to_e164
from app.core.search import like_pattern
from app.models import (
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    BookingStatus,
    Customer,
    EnquiryLead,
    LoyaltyEntry,
    MessageLog,
    Payment,
    Quotation,
    Refund,
    TravelCredit,
    Trip,
)
from app.schemas.customers import (
    CustomerBookingItem,
    CustomerDetailResponse,
    CustomerLeadItem,
    CustomerListItem,
    CustomerMergeCandidate,
    CustomerMergeRequest,
    CustomerMergeResponse,
    CustomerQuotationItem,
    CustomerSearchRequest,
    CustomerSearchResponse,
    CustomerUpdateRequest,
)
from app.services.follow_up_consent import OPT_OUT_SOURCES

_NON_DIGITS_RE = re.compile(r"\D+")
_BALANCE_DUE_STATUSES = (
    BookingStatus.CONFIRMED.value,
    BookingStatus.COMPLETED.value,
    BookingStatus.PARTIALLY_REFUNDED.value,
)
_COMPLETED_STATUS = BookingStatus.COMPLETED.value


def _strip_phone_sql(column: Any) -> Any:
    """SQL-portable digit extractor for phones formatted with spaces, dashes, parens, or '+'."""
    expr = column
    for ch in (" ", "-", "(", ")", "+"):
        expr = func.replace(expr, ch, "")
    return expr


def _normalize_name(name: str | None) -> str:
    return " ".join((name or "").split()).casefold()


async def resolve_active_customer(db: AsyncSession, customer: Customer) -> Customer:
    """Follow merged_into_id chain to the surviving customer (guards against cycles)."""
    current = customer
    seen: set[uuid.UUID] = {current.id}
    while current.merged_into_id is not None and current.merged_into_id not in seen:
        nxt = await db.get(Customer, current.merged_into_id)
        if nxt is None:
            break
        seen.add(nxt.id)
        current = nxt
    return current


async def get_or_create_customer_by_phone(
    db: AsyncSession,
    *,
    raw_phone: str | None,
    full_name: str,
    email: str | None = None,
) -> Customer | None:
    """Find by E.164 phone or create inside a savepoint; follow merges.

    Returns None when the phone cannot be normalised to E.164.
    """
    e164 = to_e164(raw_phone or "")
    if e164 is None:
        return None

    existing = await db.scalar(select(Customer).where(Customer.phone == e164))
    if existing is not None:
        return await resolve_active_customer(db, existing)

    clean_name = " ".join((full_name or "").split())[:150] or "Customer"
    clean_email = (email or "").strip()[:254] or None
    try:
        async with db.begin_nested():
            customer = Customer(
                phone=e164,
                full_name=clean_name,
                email=clean_email,
                tags=[],
                marketing_consent=False,
            )
            db.add(customer)
            await db.flush()
            return customer
    except IntegrityError:
        winner = await db.scalar(select(Customer).where(Customer.phone == e164))
        if winner is None:
            raise
        return await resolve_active_customer(db, winner)


async def link_customer(db: AsyncSession, booking: Booking) -> uuid.UUID | None:
    """Link a booking to its Customer profile by E.164 phone (never fails on unusable phone)."""
    customer = await get_or_create_customer_by_phone(
        db,
        raw_phone=booking.lead_phone,
        full_name=booking.lead_name,
        email=booking.lead_email,
    )
    if customer is None:
        booking.customer_id = None
        return None
    booking.customer_id = customer.id
    return customer.id


async def list_customer_tags(db: AsyncSession) -> list[str]:
    """Distinct tags across non-merged customers, sorted case-insensitively."""
    rows = (
        await db.execute(
            select(Customer.tags).where(Customer.merged_into_id.is_(None))
        )
    ).scalars().all()
    by_lower: dict[str, str] = {}
    for raw_tags in rows:
        if not isinstance(raw_tags, list):
            continue
        for item in raw_tags:
            if isinstance(item, str):
                tag = item.strip()
                if tag and tag.casefold() not in by_lower:
                    by_lower[tag.casefold()] = tag
    return [by_lower[k] for k in sorted(by_lower)]


async def search_customers(
    db: AsyncSession,
    payload: CustomerSearchRequest,
) -> CustomerSearchResponse:
    """Search non-merged customers with grouped booking aggregates (single query, no N+1)."""
    filters = [Customer.merged_into_id.is_(None)]

    if payload.query:
        pattern = like_pattern(payload.query)
        digits = _NON_DIGITS_RE.sub("", payload.query)
        clauses = [
            Customer.full_name.ilike(pattern, escape="\\"),
            Customer.email.ilike(pattern, escape="\\"),
            Customer.phone.ilike(pattern, escape="\\"),
        ]
        if len(digits) >= 4:
            clauses.append(
                _strip_phone_sql(Customer.phone).like(like_pattern(digits), escape="\\")
            )
        filters.append(or_(*clauses))

    if payload.tag:
        # json.dumps matches how the column stores the tag, including non-English letters.
        escaped_tag = like_pattern(json.dumps(payload.tag.lower()))
        filters.append(func.lower(cast(Customer.tags, String)).like(escaped_tag, escape="\\"))

    total = int(
        await db.scalar(select(func.count(Customer.id)).where(*filters)) or 0
    )
    if total == 0:
        return CustomerSearchResponse(
            items=[], total=0, page=payload.page, page_size=payload.page_size
        )

    agg = (
        select(
            Booking.customer_id.label("customer_id"),
            func.count(Booking.id).label("bookings_count"),
            func.sum(
                case((Booking.status == _COMPLETED_STATUS, 1), else_=0)
            ).label("trips_completed"),
            func.max(Batch.start_date).label("last_trip_date"),
            func.sum(
                case(
                    (Booking.status.in_(_BALANCE_DUE_STATUSES), Booking.balance_due_inr),
                    else_=0,
                )
            ).label("outstanding_balance_inr"),
        )
        .join(Batch, Batch.id == Booking.batch_id)
        .where(Booking.customer_id.is_not(None))
        .group_by(Booking.customer_id)
        .subquery()
    )

    stmt = (
        select(
            Customer,
            func.coalesce(agg.c.bookings_count, 0).label("bookings_count"),
            func.coalesce(agg.c.trips_completed, 0).label("trips_completed"),
            agg.c.last_trip_date.label("last_trip_date"),
            func.coalesce(agg.c.outstanding_balance_inr, 0).label("outstanding_balance_inr"),
        )
        .outerjoin(agg, agg.c.customer_id == Customer.id)
        .where(*filters)
        .order_by(Customer.updated_at.desc(), Customer.id.desc())
        .offset((payload.page - 1) * payload.page_size)
        .limit(payload.page_size)
    )
    rows = (await db.execute(stmt)).all()
    items = [
        CustomerListItem(
            id=customer.id,
            phone=customer.phone,
            full_name=customer.full_name,
            email=customer.email,
            tags=customer.normalized_tags(),
            marketing_consent=customer.marketing_consent,
            bookings_count=int(bookings_count or 0),
            trips_completed=int(trips_completed or 0),
            last_trip_date=last_trip_date,
            outstanding_balance_inr=int(outstanding_balance_inr or 0),
            created_at=customer.created_at,
            updated_at=customer.updated_at,
        )
        for (
            customer,
            bookings_count,
            trips_completed,
            last_trip_date,
            outstanding_balance_inr,
        ) in rows
    ]
    return CustomerSearchResponse(
        items=items, total=total, page=payload.page, page_size=payload.page_size
    )


async def get_customer_detail(
    db: AsyncSession,
    customer_id: uuid.UUID,
) -> CustomerDetailResponse:
    """Customer profile, bookings, leads, quotations, and payment-based lifetime value."""
    customer = (
        await db.execute(
            select(Customer)
            .where(Customer.id == customer_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if customer is None:
        raise NotFoundError("Customer was not found.")

    # Include numbers merged into this profile, so enquiries made from them stay visible.
    merged = (
        await db.execute(
            select(Customer.id, Customer.phone).where(Customer.merged_into_id == customer.id)
        )
    ).all()
    customer_ids = [customer.id, *(row.id for row in merged)]
    phones = [customer.phone, *(row.phone for row in merged)]

    booking_rows = (
        await db.execute(
            select(Booking, Batch, Trip)
            .join(Batch, Batch.id == Booking.batch_id)
            .join(Trip, Trip.id == Batch.trip_id)
            .where(Booking.customer_id.in_(customer_ids))
            .order_by(Booking.created_at.desc())
        )
    ).all()
    booking_ids = [b.id for b, _, _ in booking_rows]

    captured_paise = 0
    refunded_paise = 0
    if booking_ids:
        captured_paise = int(
            await db.scalar(
                select(func.coalesce(func.sum(Payment.amount_paise), 0)).where(
                    Payment.booking_id.in_(booking_ids),
                    Payment.status == "CAPTURED",
                )
            )
            or 0
        )
        refunded_paise = int(
            await db.scalar(
                select(func.coalesce(func.sum(Refund.amount_paise), 0)).where(
                    Refund.booking_id.in_(booking_ids),
                    Refund.status == "PROCESSED",
                )
            )
            or 0
        )

    lead_rows = list(
        (
            await db.scalars(
                select(EnquiryLead)
                .where(
                    or_(
                        EnquiryLead.customer_id.in_(customer_ids),
                        EnquiryLead.phone.in_(phones),
                    )
                )
                .order_by(EnquiryLead.created_at.desc())
            )
        ).all()
    )
    lead_ids = [lead.id for lead in lead_rows]

    quote_clauses = [
        Quotation.customer_id.in_(customer_ids),
        Quotation.customer_phone.in_(phones),
    ]
    if lead_ids:
        quote_clauses.append(Quotation.lead_id.in_(lead_ids))
    quote_rows = (
        await db.execute(
            select(Quotation, Trip.title)
            .join(Trip, Trip.id == Quotation.trip_id)
            .where(or_(*quote_clauses))
            .order_by(Quotation.created_at.desc())
        )
    ).all()

    from app.services.loyalty import (
        available_points,
        compute_loyalty_tier,
        get_loyalty_config,
        list_customer_loyalty_entries,
    )

    loyalty_config = await get_loyalty_config(db)
    loyalty_balance = await available_points(db, customer_ids, loyalty_config)
    completed_trips_count = sum(
        1 for booking, _, _ in booking_rows if booking.status == _COMPLETED_STATUS
    )
    loyalty_tier = compute_loyalty_tier(loyalty_config, completed_trips_count)
    loyalty_entries = await list_customer_loyalty_entries(db, customer_ids)

    from app.services.messaging import list_customer_messages

    messages = await list_customer_messages(db, customer_ids)

    net_paise = captured_paise - refunded_paise
    return CustomerDetailResponse(
        id=customer.id,
        phone=customer.phone,
        full_name=customer.full_name,
        email=customer.email,
        tags=customer.normalized_tags(),
        notes=customer.notes,
        marketing_consent=customer.marketing_consent,
        marketing_consent_at=customer.marketing_consent_at,
        marketing_consent_source=customer.marketing_consent_source,
        merged_into_id=customer.merged_into_id,
        created_at=customer.created_at,
        updated_at=customer.updated_at,
        lifetime_captured_paise=captured_paise,
        lifetime_refunded_paise=refunded_paise,
        lifetime_net_paise=net_paise,
        lifetime_net_inr=net_paise / 100,
        bookings=[
            CustomerBookingItem(
                id=booking.id,
                public_reference=booking.public_reference,
                trip_title=trip.title,
                batch_code=batch.batch_code,
                start_date=batch.start_date,
                end_date=batch.end_date,
                seat_count=booking.seat_count,
                status=booking.status,
                total_amount_inr=booking.total_amount_inr,
                balance_due_inr=(
                    booking.balance_due_inr
                    if booking.status in _BALANCE_DUE_STATUSES
                    else 0
                ),
            )
            for booking, batch, trip in booking_rows
        ],
        leads=[
            CustomerLeadItem(
                id=lead.id,
                interested_trip_slug=lead.interested_trip_slug,
                status=lead.status,
                lead_score=lead.lead_score,
                source_channel=lead.source_channel,
                follow_up_on=lead.follow_up_on,
                created_at=lead.created_at,
            )
            for lead in lead_rows
        ],
        quotations=[
            CustomerQuotationItem(
                id=q.id,
                reference=q.reference,
                trip_id=q.trip_id,
                trip_title=trip_title,
                seat_count=q.seat_count,
                total_inr=q.total_inr,
                valid_until=q.valid_until,
                status=q.status,
                created_at=q.created_at,
            )
            for q, trip_title in quote_rows
        ],
        loyalty_enabled=loyalty_config.enabled,
        loyalty_balance=loyalty_balance,
        loyalty_tier=loyalty_tier,
        loyalty_entries=loyalty_entries,
        messages=messages,
    )


async def update_customer(
    db: AsyncSession,
    customer_id: uuid.UUID,
    payload: CustomerUpdateRequest,
    *,
    admin: AdminUser,
) -> CustomerDetailResponse:
    """Update editable customer fields (phone is immutable)."""
    customer = (
        await db.execute(
            select(Customer)
            .where(Customer.id == customer_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if customer is None:
        raise NotFoundError("Customer was not found.")

    changes = payload.model_dump(exclude_unset=True)
    changed_fields: list[str] = []

    if "full_name" in changes and changes["full_name"] is not None:
        customer.full_name = changes["full_name"]
        changed_fields.append("full_name")
    if "email" in changes:
        customer.email = changes["email"]
        changed_fields.append("email")
    if "tags" in changes and changes["tags"] is not None:
        customer.tags = changes["tags"]
        changed_fields.append("tags")
    if "notes" in changes:
        customer.notes = changes["notes"]
        changed_fields.append("notes")
    if "marketing_consent" in changes and changes["marketing_consent"] is not None:
        new_consent = bool(changes["marketing_consent"])
        if new_consent != customer.marketing_consent:
            customer.marketing_consent = new_consent
            customer.marketing_consent_at = datetime.now(UTC)
            customer.marketing_consent_source = "ADMIN"
            changed_fields.append("marketing_consent")

    if changed_fields:
        db.add(
            AuditLog(
                actor_admin_id=admin.id,
                action="customer.updated",
                resource_type="customer",
                resource_id=str(customer.id),
                # Field names only: never names, phones, emails or note text.
                details={"fields": sorted(changed_fields)},
            )
        )
        await db.commit()

    return await get_customer_detail(db, customer.id)


async def list_merge_candidates(
    db: AsyncSession,
    customer_id: uuid.UUID,
) -> list[CustomerMergeCandidate]:
    """Return up to 10 non-merged customers sharing email or normalised full name."""
    customer = (
        await db.execute(
            select(Customer)
            .where(Customer.id == customer_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if customer is None:
        raise NotFoundError("Customer was not found.")

    clauses = []
    norm_email = (customer.email or "").strip().lower()
    if norm_email:
        clauses.append(func.lower(Customer.email) == norm_email)

    norm_name = _normalize_name(customer.full_name)
    if norm_name:
        clauses.append(func.lower(Customer.full_name) == norm_name)

    if not clauses:
        return []

    rows = list(
        (
            await db.scalars(
                select(Customer)
                .where(
                    Customer.id != customer.id,
                    Customer.merged_into_id.is_(None),
                    or_(*clauses),
                )
                .order_by(Customer.created_at.desc())
                .limit(10)
            )
        ).all()
    )

    candidates: list[CustomerMergeCandidate] = []
    for row in rows:
        email_match = bool(norm_email and (row.email or "").strip().lower() == norm_email)
        name_match = bool(norm_name and _normalize_name(row.full_name) == norm_name)
        if email_match and name_match:
            reason = "email_and_name"
        elif email_match:
            reason = "email"
        else:
            reason = "name"
        candidates.append(
            CustomerMergeCandidate(
                id=row.id,
                phone=row.phone,
                full_name=row.full_name,
                email=row.email,
                match_reason=reason,
                created_at=row.created_at,
            )
        )
    return candidates


async def merge_customers(
    db: AsyncSession,
    survivor_id: uuid.UUID,
    payload: CustomerMergeRequest,
    *,
    admin: AdminUser,
) -> CustomerMergeResponse:
    """Manually merge a duplicate customer into a survivor under deterministic row locks."""
    if survivor_id == payload.duplicate_id:
        raise ConflictError("A customer cannot be merged into itself.")

    ordered_ids = sorted([survivor_id, payload.duplicate_id])
    rows = list(
        (
            await db.execute(
                select(Customer)
                .where(Customer.id.in_(ordered_ids))
                .order_by(Customer.id.asc())
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalars().all()
    )
    by_id = {row.id: row for row in rows}
    survivor = by_id.get(survivor_id)
    duplicate = by_id.get(payload.duplicate_id)
    if survivor is None or duplicate is None:
        raise NotFoundError("Customer was not found.")
    if survivor.merged_into_id is not None or duplicate.merged_into_id is not None:
        raise ConflictError("Already merged customers cannot be merged again.")

    bookings_res = await db.execute(
        update(Booking)
        .where(Booking.customer_id == duplicate.id)
        .values(customer_id=survivor.id)
    )
    leads_res = await db.execute(
        update(EnquiryLead)
        .where(EnquiryLead.customer_id == duplicate.id)
        .values(customer_id=survivor.id)
    )
    quotes_res = await db.execute(
        update(Quotation)
        .where(Quotation.customer_id == duplicate.id)
        .values(customer_id=survivor.id)
    )
    await db.execute(
        update(LoyaltyEntry)
        .where(LoyaltyEntry.customer_id == duplicate.id)
        .values(customer_id=survivor.id)
    )
    await db.execute(
        update(TravelCredit)
        .where(TravelCredit.customer_id == duplicate.id)
        .values(customer_id=survivor.id)
    )
    await db.execute(
        update(MessageLog)
        .where(MessageLog.customer_id == duplicate.id)
        .values(customer_id=survivor.id)
    )

    # Union tags preserving survivor order and deduplicating case-insensitively.
    merged_tags: list[str] = []
    seen_tags: set[str] = set()
    for tag in survivor.normalized_tags() + duplicate.normalized_tags():
        clean = tag.strip()
        key = clean.casefold()
        if clean and key not in seen_tags:
            seen_tags.add(key)
            merged_tags.append(clean)
    survivor.tags = merged_tags

    # Append duplicate notes to survivor notes.
    dup_notes = (duplicate.notes or "").strip()
    if dup_notes:
        surv_notes = (survivor.notes or "").strip()
        survivor.notes = f"{surv_notes}\n\n{dup_notes}" if surv_notes else dup_notes

    # An opt-out on either profile survives the merge; a STOP reply is the stronger one.
    opted_out = [
        c.marketing_consent_source
        for c in (survivor, duplicate)
        if not c.marketing_consent and c.marketing_consent_source in OPT_OUT_SOURCES
    ]
    if opted_out:
        source = "WHATSAPP_STOP" if "WHATSAPP_STOP" in opted_out else "OPT_OUT"
        if survivor.marketing_consent or survivor.marketing_consent_source != source:
            survivor.marketing_consent = False
            survivor.marketing_consent_at = datetime.now(UTC)
            survivor.marketing_consent_source = source
    # Consent stays true ONLY if both profiles had marketing consent.
    elif survivor.marketing_consent and not duplicate.marketing_consent:
        survivor.marketing_consent = False
        survivor.marketing_consent_at = datetime.now(UTC)
        survivor.marketing_consent_source = "MERGE"

    # Duplicate retains its phone and points to survivor, as do profiles merged into it earlier.
    duplicate.merged_into_id = survivor.id
    await db.execute(
        update(Customer)
        .where(Customer.merged_into_id == duplicate.id)
        .values(merged_into_id=survivor.id)
    )

    bookings_moved = int(bookings_res.rowcount or 0)
    leads_moved = int(leads_res.rowcount or 0)
    quotations_moved = int(quotes_res.rowcount or 0)

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="customer.merged",
            resource_type="customer",
            resource_id=str(survivor.id),
            # IDs, counts and the reason staff typed: never names, phones, emails or note text.
            details={
                "survivor_id": str(survivor.id),
                "duplicate_id": str(duplicate.id),
                "bookings_moved": bookings_moved,
                "leads_moved": leads_moved,
                "quotations_moved": quotations_moved,
                "reason": payload.reason,
            },
        )
    )
    await db.commit()

    return CustomerMergeResponse(
        survivor_id=survivor.id,
        duplicate_id=duplicate.id,
        bookings_moved=bookings_moved,
        leads_moved=leads_moved,
        quotations_moved=quotations_moved,
        marketing_consent=survivor.marketing_consent,
        tags=merged_tags,
    )
