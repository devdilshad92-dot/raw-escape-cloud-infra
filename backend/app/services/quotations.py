"""Non-binding sales quotations: server-computed totals, transitions, revisions and expiry."""

import secrets
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.core.phone import to_e164
from app.models import (
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    BookingStatus,
    Customer,
    EnquiryLead,
    LeadStatus,
    Quotation,
    QuotationEvent,
    QuotationEventKind,
    QuotationStatus,
    QuotationVersion,
    Trip,
)
from app.schemas.quotations import (
    QuotationActivity,
    QuotationCreateRequest,
    QuotationInstalmentSchema,
    QuotationItemSchema,
    QuotationOptionResponse,
    QuotationOptionSchema,
    QuotationResponse,
    QuotationStatusUpdateRequest,
    QuotationUpdateRequest,
    QuotationVersionResponse,
)
from app.services.customers import resolve_active_customer
from app.services.quotation_documents import discard_pdf, issue_version

_LIST_LIMIT = 300
_BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

_ALLOWED_TRANSITIONS: dict[QuotationStatus, set[QuotationStatus]] = {
    QuotationStatus.DRAFT: {QuotationStatus.SENT},
    QuotationStatus.SENT: {QuotationStatus.ACCEPTED, QuotationStatus.DECLINED},
    QuotationStatus.ACCEPTED: set(),
    QuotationStatus.DECLINED: set(),
}

_QUOTABLE_LEAD_STATUSES = (
    LeadStatus.NEW.value,
    LeadStatus.CONTACTED.value,
    LeadStatus.QUALIFIED.value,
)


def _generate_reference() -> str:
    return f"QT-{''.join(secrets.choice(_BASE32_ALPHABET) for _ in range(8))}"


def chargeable_seats(q: Quotation) -> int:
    """Seats billed on a quotation (total seats minus complimentary seats)."""
    return max(0, q.seat_count - (q.complimentary_seats or 0))


def _compute_total(items: list[dict[str, object]], discount_inr: int) -> int:
    subtotal = sum(int(i["quantity"]) * int(i["unitAmountInr"]) for i in items)  # type: ignore[arg-type]
    total = subtotal - discount_inr
    if total < 0:
        raise AppError(
            "Discount cannot exceed the sum of quotation items.",
            status_code=422,
            code="negative_quotation_total",
        )
    return total


def _serialize_items(items: list[QuotationItemSchema]) -> list[dict[str, object]]:
    return [
        {
            "label": item.label,
            "quantity": item.quantity,
            "unitAmountInr": item.unit_amount_inr,
        }
        for item in items
    ]


def _serialize_options(options: list[QuotationOptionSchema]) -> list[dict[str, Any]]:
    """Number the options A, B, C and total each one; the first is recommended by default."""
    any_recommended = any(option.recommended for option in options)
    rows: list[dict[str, Any]] = []
    for index, option in enumerate(options):
        items = _serialize_items(option.items)
        rows.append(
            {
                "key": "ABCD"[index],
                "name": option.name,
                "description": option.description,
                "recommended": option.recommended or (not any_recommended and index == 0),
                "items": items,
                "discountInr": option.discount_inr,
                "totalInr": _compute_total(items, option.discount_inr),
            }
        )
    return rows


def _serialize_schedule(schedule: list[QuotationInstalmentSchema]) -> list[dict[str, Any]]:
    return [part.model_dump(mode="json", by_alias=True) for part in schedule]


def _mirror_option(quotation: Quotation, option: dict[str, Any]) -> None:
    """Keep the quotation's own price equal to one option, so every report uses one total."""
    quotation.items = list(option["items"])
    quotation.discount_inr = int(option["discountInr"])
    quotation.total_inr = int(option["totalInr"])


def is_expired(quotation: Quotation) -> bool:
    return quotation.status == QuotationStatus.SENT.value and quotation.valid_until < today_ist()


def _to_response(
    quotation: Quotation,
    *,
    trip: Trip,
    batch: Batch | None,
    versions: list[QuotationVersionResponse],
    activity: QuotationActivity,
    booking: tuple[uuid.UUID, str] | None = None,
) -> QuotationResponse:
    items = [QuotationItemSchema.model_validate(item) for item in (quotation.items or [])]
    return QuotationResponse(
        id=quotation.id,
        reference=quotation.reference,
        lead_id=quotation.lead_id,
        organization_id=quotation.organization_id,
        customer_id=quotation.customer_id,
        customer_name=quotation.customer_name,
        customer_phone=quotation.customer_phone,
        trip_id=quotation.trip_id,
        trip_title=trip.title,
        batch_id=quotation.batch_id,
        batch_code=batch.batch_code if batch else None,
        batch_start_date=batch.start_date if batch else None,
        batch_end_date=batch.end_date if batch else None,
        seat_count=quotation.seat_count,
        complimentary_seats=quotation.complimentary_seats or 0,
        booking_id=booking[0] if booking else None,
        booking_reference=booking[1] if booking else None,
        items=items,
        discount_inr=quotation.discount_inr,
        total_inr=quotation.total_inr,
        valid_until=quotation.valid_until,
        status=quotation.status,  # type: ignore[arg-type]
        expired=is_expired(quotation),
        note=quotation.note,
        design=quotation.design,  # type: ignore[arg-type]
        options=[QuotationOptionResponse.model_validate(o) for o in (quotation.options or [])],
        payment_schedule=[
            QuotationInstalmentSchema.model_validate(p) for p in (quotation.payment_schedule or [])
        ],
        revision=quotation.revision,
        accepted_option_key=quotation.accepted_option_key,
        accepted_at=quotation.accepted_at,
        share_expires_at=quotation.share_expires_at if quotation.share_token_hash else None,
        activity=activity,
        versions=versions,
        sent_at=quotation.sent_at,
        created_by_admin_id=quotation.created_by_admin_id,
        created_at=quotation.created_at,
        updated_at=quotation.updated_at,
    )


async def _bookings_for(
    db: AsyncSession, quotation_ids: list[uuid.UUID]
) -> dict[uuid.UUID, tuple[uuid.UUID, str]]:
    """Active (non-cancelled) booking created from each quotation."""
    if not quotation_ids:
        return {}
    rows = await db.execute(
        select(Booking.quotation_id, Booking.id, Booking.public_reference).where(
            Booking.quotation_id.in_(quotation_ids),
            Booking.status != BookingStatus.CANCELLED.value,
        )
    )
    return {qid: (bid, ref) for qid, bid, ref in rows if qid is not None}


async def _versions_for(
    db: AsyncSession, quotation_ids: list[uuid.UUID]
) -> dict[uuid.UUID, list[QuotationVersionResponse]]:
    """Issued copies by quotation, without loading their full contents."""
    found: dict[uuid.UUID, list[QuotationVersionResponse]] = {}
    if not quotation_ids:
        return found
    rows = await db.execute(
        select(
            QuotationVersion.quotation_id,
            QuotationVersion.revision,
            QuotationVersion.issued_at,
            QuotationVersion.total_inr,
            QuotationVersion.valid_until,
            QuotationVersion.pdf_size_bytes,
        )
        .where(QuotationVersion.quotation_id.in_(quotation_ids))
        .order_by(QuotationVersion.revision.desc())
    )
    for quotation_id, revision, issued_at, total, valid_until, size in rows:
        found.setdefault(quotation_id, []).append(
            QuotationVersionResponse(
                revision=revision,
                issued_at=issued_at,
                total_inr=total,
                valid_until=valid_until,
                pdf_size_bytes=size,
            )
        )
    return found


async def _activity_for(
    db: AsyncSession, quotation_ids: list[uuid.UUID]
) -> dict[uuid.UUID, QuotationActivity]:
    """What each customer did with the revision the quotation is on now."""
    found: dict[uuid.UUID, QuotationActivity] = {}
    if not quotation_ids:
        return found
    rows = await db.scalars(
        select(QuotationEvent)
        .join(Quotation, Quotation.id == QuotationEvent.quotation_id)
        .where(
            QuotationEvent.quotation_id.in_(quotation_ids),
            QuotationEvent.revision == Quotation.revision,
        )
        .order_by(QuotationEvent.created_at)
    )
    for event in rows:
        activity = found.setdefault(event.quotation_id, QuotationActivity())
        if event.kind == QuotationEventKind.OPENED.value:
            activity.open_count += 1
            activity.last_opened_at = event.created_at
        elif event.kind == QuotationEventKind.PDF_DOWNLOADED.value:
            activity.download_count += 1
        elif event.kind == QuotationEventKind.CHANGES_REQUESTED.value:
            activity.change_request = event.message
            activity.change_requested_at = event.created_at
        elif event.kind == QuotationEventKind.ACCEPTED.value:
            activity.change_request = None
            activity.change_requested_at = None
    return found


async def _resolve_customer_id(
    db: AsyncSession,
    *,
    lead: EnquiryLead | None,
    phone: str | None,
) -> uuid.UUID | None:
    if lead is not None and lead.customer_id is not None:
        cust = await db.get(Customer, lead.customer_id)
        if cust is not None:
            return (await resolve_active_customer(db, cust)).id
    e164 = to_e164(phone or "")
    if e164 is not None:
        cust = await db.scalar(select(Customer).where(Customer.phone == e164))
        if cust is not None:
            return (await resolve_active_customer(db, cust)).id
    return None


async def _validate_trip_and_batch(
    db: AsyncSession, trip_id: uuid.UUID, batch_id: uuid.UUID | None
) -> tuple[Trip, Batch | None]:
    trip = await db.get(Trip, trip_id)
    if trip is None:
        raise NotFoundError("Trip was not found.")
    batch = None
    if batch_id is not None:
        batch = await db.get(Batch, batch_id)
        if batch is None:
            raise NotFoundError("Batch was not found.")
        if batch.trip_id != trip.id:
            raise AppError(
                "Selected batch does not belong to the selected trip.",
                status_code=422,
                code="batch_trip_mismatch",
            )
    return trip, batch


async def _unique_reference(db: AsyncSession) -> str:
    for _ in range(5):
        candidate = _generate_reference()
        exists = await db.scalar(
            select(Quotation.id).where(Quotation.reference == candidate).limit(1)
        )
        if exists is None:
            return candidate
    raise ConflictError("Could not generate a unique quotation reference.")


async def create_quotation(
    db: AsyncSession,
    payload: QuotationCreateRequest,
    *,
    admin: AdminUser,
) -> QuotationResponse:
    trip, batch = await _validate_trip_and_batch(db, payload.trip_id, payload.batch_id)

    lead = None
    if payload.lead_id is not None:
        # Fresh read: the lead's organization link may have just changed.
        lead = await db.get(EnquiryLead, payload.lead_id, populate_existing=True)
        if lead is None:
            raise NotFoundError("Lead was not found.")

    options = _serialize_options(payload.options)
    serialized_items = _serialize_items(payload.items)
    total_inr = 0 if options else _compute_total(serialized_items, payload.discount_inr)
    customer_id = await _resolve_customer_id(db, lead=lead, phone=payload.customer_phone)

    quotation = Quotation(
        reference=await _unique_reference(db),
        lead_id=lead.id if lead else None,
        # The lead's organization carries onto its quotation; staff can change it later.
        organization_id=lead.organization_id if lead else None,
        customer_id=customer_id,
        customer_name=payload.customer_name,
        customer_phone=payload.customer_phone,
        trip_id=trip.id,
        batch_id=batch.id if batch else None,
        seat_count=payload.seat_count,
        complimentary_seats=payload.complimentary_seats,
        items=serialized_items,
        discount_inr=payload.discount_inr,
        total_inr=total_inr,
        valid_until=payload.valid_until,
        status=QuotationStatus.DRAFT.value,
        note=payload.note,
        design=payload.design,
        options=options,
        payment_schedule=_serialize_schedule(payload.payment_schedule),
        revision=1,
        created_by_admin_id=admin.id,
    )
    if options:
        _mirror_option(quotation, next(o for o in options if o["recommended"]))
    db.add(quotation)
    await db.flush()
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="quotation.created",
            resource_type="quotation",
            resource_id=str(quotation.id),
            details={"reference": quotation.reference, "lead_id": str(lead.id) if lead else None},
        )
    )
    await db.commit()
    await db.refresh(quotation)
    return await get_quotation(db, quotation.id)


async def list_quotations(
    db: AsyncSession,
    *,
    lead_id: uuid.UUID | None = None,
    status: str | None = None,
) -> list[QuotationResponse]:
    stmt = (
        select(Quotation, Trip, Batch)
        .join(Trip, Trip.id == Quotation.trip_id)
        .outerjoin(Batch, Batch.id == Quotation.batch_id)
        .order_by(Quotation.created_at.desc(), Quotation.id.desc())
        .limit(_LIST_LIMIT)
    )
    if lead_id is not None:
        stmt = stmt.where(Quotation.lead_id == lead_id)
    if status is not None:
        stmt = stmt.where(Quotation.status == status)
    rows = (await db.execute(stmt)).all()
    ids = [q.id for q, _, _ in rows]
    versions = await _versions_for(db, ids)
    activity = await _activity_for(db, ids)
    bookings = await _bookings_for(db, ids)
    return [
        _to_response(
            q,
            trip=trip,
            batch=batch,
            versions=versions.get(q.id, []),
            activity=activity.get(q.id, QuotationActivity()),
            booking=bookings.get(q.id),
        )
        for q, trip, batch in rows
    ]


async def get_quotation(
    db: AsyncSession, quotation_id: uuid.UUID
) -> QuotationResponse:
    row = (
        await db.execute(
            select(Quotation, Trip, Batch)
            .join(Trip, Trip.id == Quotation.trip_id)
            .outerjoin(Batch, Batch.id == Quotation.batch_id)
            .where(Quotation.id == quotation_id)
        )
    ).first()
    if row is None:
        raise NotFoundError("Quotation was not found.")
    q, trip, batch = row
    versions = await _versions_for(db, [q.id])
    activity = await _activity_for(db, [q.id])
    bookings = await _bookings_for(db, [q.id])
    return _to_response(
        q,
        trip=trip,
        batch=batch,
        versions=versions.get(q.id, []),
        activity=activity.get(q.id, QuotationActivity()),
        booking=bookings.get(q.id),
    )


async def update_quotation(
    db: AsyncSession,
    quotation_id: uuid.UUID,
    payload: QuotationUpdateRequest,
    *,
    admin: AdminUser,
) -> QuotationResponse:
    # Locked so an edit cannot slip in after the quote has been sent.
    quotation = (
        await db.execute(
            select(Quotation)
            .where(Quotation.id == quotation_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if quotation is None:
        raise NotFoundError("Quotation was not found.")
    if quotation.status != QuotationStatus.DRAFT.value:
        raise ConflictError("Only DRAFT quotations can be edited.")

    changes = payload.model_dump(exclude_unset=True)
    target_trip_id = changes.get("trip_id") or quotation.trip_id
    target_batch_id = changes.get("batch_id", quotation.batch_id)
    trip, batch = await _validate_trip_and_batch(db, target_trip_id, target_batch_id)

    if "customer_name" in changes and changes["customer_name"] is not None:
        quotation.customer_name = changes["customer_name"]
    if "customer_phone" in changes:
        quotation.customer_phone = changes["customer_phone"]
        lead = await db.get(EnquiryLead, quotation.lead_id) if quotation.lead_id else None
        quotation.customer_id = await _resolve_customer_id(
            db, lead=lead, phone=quotation.customer_phone
        )
    if "trip_id" in changes and changes["trip_id"] is not None:
        quotation.trip_id = trip.id
    if "batch_id" in changes:
        quotation.batch_id = batch.id if batch else None
    if "seat_count" in changes and changes["seat_count"] is not None:
        quotation.seat_count = changes["seat_count"]
    if "complimentary_seats" in changes and changes["complimentary_seats"] is not None:
        quotation.complimentary_seats = changes["complimentary_seats"]
    if (quotation.complimentary_seats or 0) >= quotation.seat_count:
        raise AppError(
            "Complimentary seats must be less than total seats.",
            status_code=422,
            code="invalid_complimentary_seats",
        )
    if "valid_until" in changes and changes["valid_until"] is not None:
        quotation.valid_until = changes["valid_until"]
    if "note" in changes:
        quotation.note = changes["note"]
    if changes.get("design") is not None:
        quotation.design = changes["design"]
    if payload.payment_schedule is not None:
        quotation.payment_schedule = _serialize_schedule(payload.payment_schedule)

    options = (
        _serialize_options(payload.options)
        if payload.options is not None
        else list(quotation.options or [])
    )
    quotation.options = options
    items = (
        _serialize_items(payload.items)
        if "items" in changes and payload.items is not None
        else list(quotation.items or [])
    )
    discount_inr = (
        changes["discount_inr"]
        if "discount_inr" in changes and changes["discount_inr"] is not None
        else quotation.discount_inr
    )
    quotation.items = items
    quotation.discount_inr = discount_inr
    if options:
        _mirror_option(quotation, next(o for o in options if o["recommended"]))
    else:
        quotation.total_inr = _compute_total(items, discount_inr)

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="quotation.updated",
            resource_type="quotation",
            resource_id=str(quotation.id),
            # Field names only: never names, phones, or note text.
            details={"fields": sorted(changes)},
        )
    )
    await db.commit()
    await db.refresh(quotation)
    return await get_quotation(db, quotation.id)


async def lock_quotation(db: AsyncSession, quotation_id: uuid.UUID) -> Quotation:
    quotation = (
        await db.execute(
            select(Quotation)
            .where(Quotation.id == quotation_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if quotation is None:
        raise NotFoundError("Quotation was not found.")
    return quotation


def accept_quotation(quotation: Quotation, option_key: str | None) -> None:
    """Record an acceptance on a locked quotation. Reserves no seats and takes no money."""
    if quotation.status != QuotationStatus.SENT.value:
        raise ConflictError("Only a sent quotation can be accepted.")
    if is_expired(quotation):
        raise ConflictError("Expired quotations cannot be accepted.")
    options = quotation.options or []
    if options:
        chosen = next((o for o in options if o["key"] == option_key), None)
        if chosen is None:
            raise AppError(
                "Choose which package option was accepted.",
                status_code=422,
                code="quotation_option_required",
            )
        _mirror_option(quotation, chosen)
        quotation.accepted_option_key = chosen["key"]
    quotation.status = QuotationStatus.ACCEPTED.value
    quotation.accepted_at = datetime.now(UTC)


async def _send_quotation(
    db: AsyncSession, quotation_id: uuid.UUID, *, admin: AdminUser
) -> None:
    """Freeze the quotation, then mark it sent.

    The PDF takes a few seconds, so it is made before the row is locked; anything that changed
    meanwhile cancels the send instead of issuing a document that no longer matches.
    """
    row = (
        await db.execute(
            select(Quotation, Trip, Batch)
            .join(Trip, Trip.id == Quotation.trip_id)
            .outerjoin(Batch, Batch.id == Quotation.batch_id)
            .where(Quotation.id == quotation_id)
            .execution_options(populate_existing=True)
        )
    ).first()
    if row is None:
        raise NotFoundError("Quotation was not found.")
    quotation, trip, batch = row
    current = quotation.status
    if current != QuotationStatus.DRAFT.value:
        raise ConflictError(f"Cannot transition quotation from {current} to SENT.")
    if quotation.valid_until < today_ist():
        raise ConflictError("Set a valid-until date of today or later before sending.")

    read_at = quotation.updated_at
    version, storage = await issue_version(
        db, quotation, trip=trip, batch=batch, admin_id=admin.id
    )
    pdf_key = version.pdf_object_key
    try:
        quotation = await lock_quotation(db, quotation_id)
        if quotation.status != current or quotation.updated_at != read_at:
            raise ConflictError("This quotation changed while it was being sent. Try again.")
        now = datetime.now(UTC)
        quotation.status = QuotationStatus.SENT.value
        quotation.sent_at = now
        db.add(version)
        if quotation.lead_id is not None:
            await db.execute(
                update(EnquiryLead)
                .where(
                    EnquiryLead.id == quotation.lead_id,
                    EnquiryLead.status.in_(_QUOTABLE_LEAD_STATUSES),
                )
                .values(status=LeadStatus.QUOTED.value, updated_at=now)
            )
        _audit(
            db,
            quotation,
            "quotation.status_updated",
            admin_id=admin.id,
            details={
                "from": current,
                "to": QuotationStatus.SENT.value,
                "revision": version.revision,
                "pdf_sha256": version.pdf_sha256,
            },
        )
        await db.commit()
    except BaseException:
        await db.rollback()
        await discard_pdf(storage, pdf_key)
        raise


def _audit(
    db: AsyncSession,
    quotation: Quotation,
    action: str,
    *,
    admin_id: uuid.UUID | None,
    details: dict[str, Any],
) -> None:
    db.add(
        AuditLog(
            actor_admin_id=admin_id,
            action=action,
            resource_type="quotation",
            resource_id=str(quotation.id),
            details=details,
        )
    )


async def transition_quotation_status(
    db: AsyncSession,
    quotation_id: uuid.UUID,
    payload: QuotationStatusUpdateRequest,
    *,
    admin: AdminUser,
) -> QuotationResponse:
    target = QuotationStatus(payload.status)
    if target == QuotationStatus.SENT:
        await _send_quotation(db, quotation_id, admin=admin)
        return await get_quotation(db, quotation_id)

    quotation = await lock_quotation(db, quotation_id)
    current = QuotationStatus(quotation.status)
    if target not in _ALLOWED_TRANSITIONS[current]:
        raise ConflictError(
            f"Cannot transition quotation from {current.value} to {target.value}."
        )
    if target == QuotationStatus.ACCEPTED:
        accept_quotation(quotation, payload.option_key)
    else:
        quotation.status = target.value
    _audit(
        db,
        quotation,
        "quotation.status_updated",
        admin_id=admin.id,
        details={"from": current.value, "to": target.value, "option": payload.option_key},
    )
    await db.commit()
    return await get_quotation(db, quotation.id)


async def revise_quotation(
    db: AsyncSession, quotation_id: uuid.UUID, *, admin: AdminUser
) -> QuotationResponse:
    """Reopen a sent or declined quotation as the next revision. Earlier copies are kept."""
    quotation = await lock_quotation(db, quotation_id)
    previous = quotation.status
    if previous not in {QuotationStatus.SENT.value, QuotationStatus.DECLINED.value}:
        raise ConflictError("Only a sent or declined quotation can be revised.")
    quotation.revision += 1
    quotation.status = QuotationStatus.DRAFT.value
    _audit(
        db,
        quotation,
        "quotation.revised",
        admin_id=admin.id,
        details={"from": previous, "revision": quotation.revision},
    )
    await db.commit()
    return await get_quotation(db, quotation.id)
