"""Organizations (colleges and companies) that book groups.

An organization is kept apart from its coordinator (on the booking) and its payers (on
payments). Links are explicit staff choices: nothing is merged or matched by phone.
"""

import re
import uuid
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictError, NotFoundError
from app.models import (
    TRAVELLING_STATUSES,
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    BookingStatus,
    EnquiryLead,
    Organization,
    OrganizationContactNote,
    Payment,
    Quotation,
    Refund,
    Trip,
)
from app.schemas.organizations import (
    BookingCoordinatorRequest,
    OrganizationBookingRow,
    OrganizationCreateRequest,
    OrganizationDetail,
    OrganizationNoteCreateRequest,
    OrganizationSummary,
    OrganizationTimelineEvent,
    OrganizationUpdateRequest,
)
from app.services.public_catalog import format_inr

_NON_WORD = re.compile(r"[^a-z0-9]+")
# Words that do not tell two organizations apart.
_FILLER = {"the", "of", "and", "pvt", "private", "ltd", "limited", "llp", "inc", "co"}


def normalize_name(name: str) -> str:
    words = [w for w in _NON_WORD.sub(" ", name.lower()).split() if w not in _FILLER]
    return " ".join(words)[:150]


def _audit(
    db: AsyncSession,
    admin: AdminUser,
    action: str,
    resource_id: str,
    details: dict,
    *,
    resource_type: str = "organization",
) -> None:
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action=action,
            resource_type=resource_type,
            resource_id=resource_id,
            details=details,
        )
    )


async def _counts(db: AsyncSession, ids: list[uuid.UUID]) -> dict[uuid.UUID, tuple[int, int, int]]:
    if not ids:
        return {}

    async def count(model) -> dict[uuid.UUID, int]:  # type: ignore[no-untyped-def]
        rows = await db.execute(
            select(model.organization_id, func.count())
            .where(model.organization_id.in_(ids))
            .group_by(model.organization_id)
        )
        return {org_id: n for org_id, n in rows.all()}

    leads, quotes, bookings = (
        await count(EnquiryLead),
        await count(Quotation),
        await count(Booking),
    )
    return {i: (leads.get(i, 0), quotes.get(i, 0), bookings.get(i, 0)) for i in ids}


def _summary(org: Organization, counts: tuple[int, int, int]) -> OrganizationSummary:
    return OrganizationSummary(
        id=org.id,
        name=org.name,
        kind=org.kind,
        city=org.city,
        lead_count=counts[0],
        quotation_count=counts[1],
        booking_count=counts[2],
        created_at=org.created_at,
    )


async def find_similar(
    db: AsyncSession, name: str, kind: str, city: str | None
) -> list[Organization]:
    """Organizations staff probably mean: same type and name words, city not contradicting."""
    rows = (
        await db.execute(
            select(Organization).where(
                Organization.normalized_name == normalize_name(name), Organization.kind == kind
            )
        )
    ).scalars()
    wanted_city = (city or "").strip().lower()
    return [
        org
        for org in rows
        if not wanted_city or not org.city or org.city.strip().lower() == wanted_city
    ]


async def suggest_organizations(
    db: AsyncSession, name: str, kind: str, city: str | None
) -> list[OrganizationSummary]:
    similar = await find_similar(db, name, kind, city)
    counts = await _counts(db, [o.id for o in similar])
    return [_summary(o, counts[o.id]) for o in similar]


_DUPLICATE_MESSAGE = (
    "An organization with this name already exists. Use it, or confirm this is a different one."
)


async def _lock_name(db: AsyncSession, name: str, kind: str) -> None:
    """Serialize duplicate checks for one name and type until the transaction ends."""
    bind = db.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        key = f"organization:{kind}:{normalize_name(name)}"
        await db.execute(select(func.pg_advisory_xact_lock(func.hashtext(key))))


async def _guard_duplicate(
    db: AsyncSession,
    name: str,
    kind: str,
    city: str | None,
    *,
    confirm_new: bool,
    self_id: uuid.UUID | None = None,
) -> None:
    await _lock_name(db, name, kind)
    if confirm_new:
        return
    similar = [o for o in await find_similar(db, name, kind, city) if o.id != self_id]
    if similar:
        raise ConflictError(_DUPLICATE_MESSAGE, code="organization_duplicate")


async def create_organization(
    db: AsyncSession, payload: OrganizationCreateRequest, *, admin: AdminUser
) -> OrganizationSummary:
    await _guard_duplicate(
        db, payload.name, payload.kind, payload.city, confirm_new=payload.confirm_new
    )
    org = Organization(
        name=payload.name,
        normalized_name=normalize_name(payload.name),
        kind=payload.kind,
        city=payload.city,
        notes=payload.notes,
    )
    db.add(org)
    await db.flush()
    _audit(db, admin, "organization.created", str(org.id), {"kind": org.kind})
    await db.commit()
    await db.refresh(org)
    return _summary(org, (0, 0, 0))


async def update_organization(
    db: AsyncSession, org_id: uuid.UUID, payload: OrganizationUpdateRequest, *, admin: AdminUser
) -> OrganizationDetail:
    org = await db.get(Organization, org_id, with_for_update=True)
    if org is None:
        raise NotFoundError("Organization was not found.")
    changes = payload.model_dump(exclude_unset=True, exclude={"confirm_new"})
    new_name = changes.get("name") or org.name
    new_city = changes.get("city", org.city)
    if normalize_name(new_name) != org.normalized_name or new_city != org.city:
        await _guard_duplicate(
            db, new_name, org.kind, new_city, confirm_new=payload.confirm_new, self_id=org.id
        )
    if "name" in changes and changes["name"]:
        org.name = changes["name"]
        org.normalized_name = normalize_name(changes["name"])
    if "city" in changes:
        org.city = changes["city"]
    if "notes" in changes:
        org.notes = changes["notes"]
    _audit(db, admin, "organization.updated", str(org.id), {"fields": sorted(changes)})
    await db.commit()
    return await get_organization(db, org_id)


async def list_organizations(
    db: AsyncSession, *, query: str | None, kind: str | None, limit: int = 100
) -> list[OrganizationSummary]:
    stmt = select(Organization)
    if kind:
        stmt = stmt.where(Organization.kind == kind)
    if query and query.strip():
        needle = normalize_name(query) or query.strip().lower()
        stmt = stmt.where(Organization.normalized_name.contains(needle))
    orgs = list((await db.execute(stmt.order_by(Organization.name).limit(limit))).scalars())
    counts = await _counts(db, [o.id for o in orgs])
    return [_summary(o, counts[o.id]) for o in orgs]


async def get_organization(db: AsyncSession, org_id: uuid.UUID) -> OrganizationDetail:
    org = await db.get(Organization, org_id, populate_existing=True)
    if org is None:
        raise NotFoundError("Organization was not found.")
    counts = (await _counts(db, [org.id]))[org.id]
    rows = (
        await db.execute(
            select(Booking, Batch.batch_code, Batch.start_date, Trip.title)
            .join(Batch, Batch.id == Booking.batch_id)
            .join(Trip, Trip.id == Batch.trip_id)
            .where(Booking.organization_id == org.id)
            .order_by(Batch.start_date.desc())
        )
    ).all()
    booking_ids = [b.id for b, *_ in rows]
    captured = refunded = 0
    if booking_ids:
        captured = int(
            await db.scalar(
                select(func.coalesce(func.sum(Payment.amount_paise), 0)).where(
                    Payment.booking_id.in_(booking_ids), Payment.status == "CAPTURED"
                )
            )
            or 0
        )
        refunded = int(
            await db.scalar(
                select(func.coalesce(func.sum(Refund.amount_paise), 0)).where(
                    Refund.booking_id.in_(booking_ids), Refund.status == "PROCESSED"
                )
            )
            or 0
        )
    summary = _summary(org, counts)
    return OrganizationDetail(
        **summary.model_dump(),
        notes=org.notes,
        bookings=[
            OrganizationBookingRow(
                id=b.id,
                public_reference=b.public_reference,
                status=b.status,
                seat_count=b.seat_count,
                trip_title=title,
                batch_code=code,
                start_date=start.isoformat() if start else None,
                coordinator_name=b.coordinator_name,
            )
            for b, code, start, title in rows
        ],
        seats_booked=sum(b.seat_count for b, *_ in rows if b.status in TRAVELLING_STATUSES),
        captured_paise=captured,
        refunded_paise=refunded,
    )


def _link_details(previous: uuid.UUID | None, new: uuid.UUID | None) -> dict:
    return {
        "previous_organization_id": str(previous) if previous else None,
        "organization_id": str(new) if new else None,
    }


async def _require_org(db: AsyncSession, org_id: uuid.UUID | None) -> None:
    if org_id is not None and await db.get(Organization, org_id) is None:
        raise NotFoundError("Organization was not found.")


async def link_lead(
    db: AsyncSession, lead_id: uuid.UUID, org_id: uuid.UUID | None, *, admin: AdminUser
) -> None:
    lead = await db.get(EnquiryLead, lead_id, with_for_update=True)
    if lead is None:
        raise NotFoundError("Lead was not found.")
    await _require_org(db, org_id)
    previous = lead.organization_id
    lead.organization_id = org_id
    _audit(
        db,
        admin,
        "organization.lead_linked",
        str(lead_id),
        _link_details(previous, org_id),
        resource_type="enquiry_lead",
    )
    await db.commit()


async def link_quotation(
    db: AsyncSession, quotation_id: uuid.UUID, org_id: uuid.UUID | None, *, admin: AdminUser
) -> None:
    quotation = await db.get(Quotation, quotation_id, with_for_update=True)
    if quotation is None:
        raise NotFoundError("Quotation was not found.")
    await _require_org(db, org_id)
    booked_orgs = (
        await db.execute(
            select(Booking.organization_id).where(
                Booking.quotation_id == quotation.id,
                Booking.status != BookingStatus.CANCELLED.value,
            )
        )
    ).scalars()
    if any(o is not None and o != org_id for o in booked_orgs):
        raise ConflictError("This quotation's booking belongs to a different organization.")
    previous = quotation.organization_id
    quotation.organization_id = org_id
    _audit(
        db,
        admin,
        "organization.quotation_linked",
        str(quotation_id),
        _link_details(previous, org_id),
        resource_type="quotation",
    )
    await db.commit()


async def update_booking_coordinator(
    db: AsyncSession, booking_id: uuid.UUID, payload: BookingCoordinatorRequest, *, admin: AdminUser
) -> uuid.UUID:
    booking = await db.get(Booking, booking_id, with_for_update=True)
    if booking is None:
        raise NotFoundError("Booking was not found.")
    changes = payload.model_dump(exclude_unset=True)
    previous = booking.organization_id
    if "organization_id" in changes:
        await _require_org(db, payload.organization_id)
        if booking.quotation_id is not None and payload.organization_id is not None:
            quote_org = await db.scalar(
                select(Quotation.organization_id).where(Quotation.id == booking.quotation_id)
            )
            if quote_org is not None and quote_org != payload.organization_id:
                raise ConflictError("This booking's quotation belongs to a different organization.")
        booking.organization_id = payload.organization_id
    for field in ("coordinator_name", "coordinator_phone", "coordinator_email"):
        if field in changes:
            setattr(booking, field, changes[field])
    # Never log the coordinator's contact details.
    _audit(
        db,
        admin,
        "organization.booking_updated",
        str(booking.id),
        {**_link_details(previous, booking.organization_id), "fields": sorted(changes)},
        resource_type="booking",
    )
    await db.commit()
    return booking.id


async def resolve_booking_organization(
    db: AsyncSession,
    explicit_id: uuid.UUID | None,
    quotation: Quotation | None,
    lead: EnquiryLead | None,
) -> uuid.UUID | None:
    """The organization a new desk booking belongs to: explicit, else the quote's, else the lead's.

    An explicit choice that contradicts the accepted quotation is refused rather than guessed.
    """
    quote_org = quotation.organization_id if quotation is not None else None
    if explicit_id is not None:
        if quote_org is not None and quote_org != explicit_id:
            raise ConflictError("This quotation belongs to a different organization.")
        await _require_org(db, explicit_id)
        return explicit_id
    if quote_org is not None:
        return quote_org
    return lead.organization_id if lead is not None else None


_CHANNEL_LABEL = {
    "WHATSAPP": "WhatsApp",
    "INSTAGRAM": "Instagram",
    "CALL": "Phone call",
    "EMAIL": "Email",
    "MEETING": "Meeting",
    "OTHER": "Other",
}


async def add_organization_note(
    db: AsyncSession, org_id: uuid.UUID, payload: OrganizationNoteCreateRequest, *, admin: AdminUser
) -> OrganizationTimelineEvent:
    await _require_org(db, org_id)
    # A note may point at this organization's own enquiry or booking only.
    if payload.lead_id is not None:
        lead_org = await db.scalar(
            select(EnquiryLead.organization_id).where(EnquiryLead.id == payload.lead_id)
        )
        if lead_org != org_id:
            raise ConflictError("That enquiry is not linked to this organization.")
    if payload.booking_id is not None:
        booking_org = await db.scalar(
            select(Booking.organization_id).where(Booking.id == payload.booking_id)
        )
        if booking_org != org_id:
            raise ConflictError("That booking is not linked to this organization.")
    note = OrganizationContactNote(
        organization_id=org_id,
        lead_id=payload.lead_id,
        booking_id=payload.booking_id,
        channel=payload.channel,
        summary=payload.summary,
        admin_id=admin.id,
    )
    db.add(note)
    await db.flush()
    # The summary may hold personal details, so only the channel is audited.
    _audit(db, admin, "organization.note_added", str(org_id), {"channel": payload.channel})
    await db.commit()
    await db.refresh(note)
    return OrganizationTimelineEvent(
        at=note.created_at,
        kind="NOTE",
        title=_CHANNEL_LABEL[note.channel],
        detail=note.summary,
        channel=note.channel,
        admin_name=None if admin.is_hidden else admin.full_name,
        lead_id=note.lead_id,
        booking_id=note.booking_id,
    )


async def organization_timeline(
    db: AsyncSession, org_id: uuid.UUID, *, limit: int = 200
) -> list[OrganizationTimelineEvent]:
    """Notes, enquiries, quotations, bookings and captured payments, newest first."""
    await _require_org(db, org_id)
    events: list[OrganizationTimelineEvent] = []

    notes = await db.execute(
        select(OrganizationContactNote, AdminUser.full_name, AdminUser.is_hidden)
        .outerjoin(AdminUser, AdminUser.id == OrganizationContactNote.admin_id)
        .where(OrganizationContactNote.organization_id == org_id)
    )
    for note, admin_name, hidden in notes.all():
        events.append(
            OrganizationTimelineEvent(
                at=note.created_at,
                kind="NOTE",
                title=_CHANNEL_LABEL.get(note.channel, note.channel),
                detail=note.summary,
                channel=note.channel,
                # The hidden platform admin is never named to other staff.
                admin_name=None if hidden else admin_name,
                lead_id=note.lead_id,
                booking_id=note.booking_id,
            )
        )

    leads = (
        await db.execute(select(EnquiryLead).where(EnquiryLead.organization_id == org_id))
    ).scalars()
    for lead in leads:
        size = f"{lead.headcount} people" if lead.headcount else None
        events.append(
            OrganizationTimelineEvent(
                at=lead.created_at,
                kind="ENQUIRY",
                title=f"Enquiry via {lead.source_channel.replace('_', ' ').title()}",
                detail=" · ".join(p for p in (size, lead.interested_trip_slug) if p) or None,
                channel=lead.source_channel,
                lead_id=lead.id,
            )
        )

    quotes = (
        await db.execute(select(Quotation).where(Quotation.organization_id == org_id))
    ).scalars()
    for quote in quotes:
        events.append(
            OrganizationTimelineEvent(
                at=quote.created_at,
                kind="QUOTATION",
                title=f"Quotation {quote.reference}",
                detail=f"{quote.seat_count} seats",
                quotation_id=quote.id,
            )
        )
        if quote.accepted_at is not None:
            events.append(
                OrganizationTimelineEvent(
                    at=quote.accepted_at,
                    kind="QUOTATION_ACCEPTED",
                    title=f"Quotation {quote.reference} accepted",
                    quotation_id=quote.id,
                )
            )

    bookings = (
        await db.execute(
            select(Booking, Trip.title)
            .join(Batch, Batch.id == Booking.batch_id)
            .join(Trip, Trip.id == Batch.trip_id)
            .where(Booking.organization_id == org_id)
        )
    ).all()
    booking_refs = {}
    for booking, title in bookings:
        booking_refs[booking.id] = booking.public_reference
        events.append(
            OrganizationTimelineEvent(
                at=booking.created_at,
                kind="BOOKING",
                title=f"Booking {booking.public_reference}",
                detail=f"{booking.seat_count} seats · {title} · {booking.status}",
                booking_id=booking.id,
            )
        )
    if booking_refs:
        payments = (
            await db.execute(
                select(Payment).where(
                    Payment.booking_id.in_(list(booking_refs)), Payment.status == "CAPTURED"
                )
            )
        ).scalars()
        for payment in payments:
            events.append(
                OrganizationTimelineEvent(
                    at=payment.captured_at or payment.created_at,
                    kind="PAYMENT",
                    title=f"Payment received on {booking_refs[payment.booking_id]}",
                    detail=format_inr(payment.amount_paise // 100),
                    booking_id=payment.booking_id,
                )
            )

    def _key(event: OrganizationTimelineEvent) -> datetime:
        at = event.at
        return at if at.tzinfo else at.replace(tzinfo=UTC)

    events.sort(key=_key, reverse=True)
    return events[:limit]
