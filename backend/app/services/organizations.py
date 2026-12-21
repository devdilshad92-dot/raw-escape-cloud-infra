"""Organizations (colleges and companies) that book groups.

An organization is kept apart from its coordinator (on the booking) and its payers (on
payments). Links are explicit staff choices: nothing is merged or matched by phone.
"""

import re
import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictError, NotFoundError
from app.models import (
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    BookingStatus,
    EnquiryLead,
    Organization,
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
    OrganizationSummary,
    OrganizationUpdateRequest,
)

_NON_WORD = re.compile(r"[^a-z0-9]+")
# Words that do not tell two organizations apart.
_FILLER = {"the", "of", "and", "pvt", "private", "ltd", "limited", "llp", "inc", "co"}


def normalize_name(name: str) -> str:
    words = [w for w in _NON_WORD.sub(" ", name.lower()).split() if w not in _FILLER]
    return " ".join(words)[:150]


def _audit(
    db: AsyncSession, admin: AdminUser, action: str, resource_id: str, details: dict
) -> None:
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action=action,
            resource_type="organization",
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


async def create_organization(
    db: AsyncSession, payload: OrganizationCreateRequest, *, admin: AdminUser
) -> OrganizationSummary:
    if not payload.confirm_new and await find_similar(db, payload.name, payload.kind, payload.city):
        raise ConflictError(
            "An organization with this name already exists. Use it, or confirm this is a "
            "different one.",
            code="organization_duplicate",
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
    changes = payload.model_dump(exclude_unset=True)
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
        seats_booked=sum(
            b.seat_count for b, *_ in rows if b.status != BookingStatus.CANCELLED.value
        ),
        captured_paise=captured,
        refunded_paise=refunded,
    )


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
    lead.organization_id = org_id
    _audit(db, admin, "organization.lead_linked", str(org_id), {"lead_id": str(lead_id)})
    await db.commit()


async def link_quotation(
    db: AsyncSession, quotation_id: uuid.UUID, org_id: uuid.UUID | None, *, admin: AdminUser
) -> None:
    quotation = await db.get(Quotation, quotation_id, with_for_update=True)
    if quotation is None:
        raise NotFoundError("Quotation was not found.")
    await _require_org(db, org_id)
    quotation.organization_id = org_id
    _audit(
        db, admin, "organization.quotation_linked", str(org_id), {"quotation_id": str(quotation_id)}
    )
    await db.commit()


async def update_booking_coordinator(
    db: AsyncSession, booking_id: uuid.UUID, payload: BookingCoordinatorRequest, *, admin: AdminUser
) -> uuid.UUID:
    booking = await db.get(Booking, booking_id, with_for_update=True)
    if booking is None:
        raise NotFoundError("Booking was not found.")
    changes = payload.model_dump(exclude_unset=True)
    if "organization_id" in changes:
        await _require_org(db, payload.organization_id)
        booking.organization_id = payload.organization_id
    for field in ("coordinator_name", "coordinator_phone", "coordinator_email"):
        if field in changes:
            setattr(booking, field, changes[field])
    # Never log the coordinator's contact details.
    _audit(
        db,
        admin,
        "organization.booking_updated",
        str(booking.organization_id),
        {"booking_id": str(booking.id), "fields": sorted(changes)},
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
