"""Waiver versions, and each traveller's signature. With none published, nobody has to sign."""

import html
import uuid
from datetime import UTC, date, datetime

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import BUSINESS_TZ, today_ist
from app.core.config import get_settings
from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.core.rate_limit import booking_update_rate_limiter
from app.models import (
    TRAVELLING_STATUSES,
    AdminUser,
    AuditLog,
    Booking,
    Traveler,
    WaiverSignature,
    WaiverStatus,
    WaiverVersion,
)
from app.models.booking import born_under_18, same_person
from app.schemas.waiver import (
    CANVAS_HEIGHT,
    CANVAS_WIDTH,
    BookingWaiversResponse,
    WaiverSignRequest,
    WaiverTextSchema,
    WaiverTravelerStatus,
    WaiverVersionResponse,
    WaiverWriteRequest,
)
from app.services.batch_access import ensure_batch_access
from app.services.booking import _is_authorized_for_booking, _load_booking_with_relations
from app.services.brochure.service import _to_pdf
from app.services.roster_revision import bump_roster_revision

_DRAFT = WaiverStatus.DRAFT.value
_PUBLISHED = WaiverStatus.PUBLISHED.value


# --- Versions ---------------------------------------------------------------------------------


async def published_waiver(db: AsyncSession) -> WaiverVersion | None:
    return await db.scalar(select(WaiverVersion).where(WaiverVersion.status == _PUBLISHED))


async def list_waivers(db: AsyncSession) -> list[WaiverVersionResponse]:
    counts = dict(
        (
            await db.execute(
                select(WaiverSignature.waiver_version_id, func.count()).group_by(
                    WaiverSignature.waiver_version_id
                )
            )
        )
        .tuples()
        .all()
    )
    rows = await db.scalars(select(WaiverVersion).order_by(WaiverVersion.created_at.desc()))
    responses = []
    for row in rows:
        item = WaiverVersionResponse.model_validate(row)
        item.signature_count = counts.get(row.id, 0)
        responses.append(item)
    return responses


async def _lock_waiver(db: AsyncSession, waiver_id: uuid.UUID) -> WaiverVersion:
    waiver = await db.scalar(
        select(WaiverVersion)
        .where(WaiverVersion.id == waiver_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if waiver is None:
        raise NotFoundError("Waiver was not found.")
    return waiver


def _audit(db: AsyncSession, waiver: WaiverVersion, admin: AdminUser, action: str) -> None:
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action=f"waiver.{action}",
            resource_type="waiver_version",
            resource_id=str(waiver.id),
            details={"title": waiver.title, "version": waiver.version},
        )
    )


async def _finish(
    db: AsyncSession, waiver: WaiverVersion, admin: AdminUser, action: str
) -> WaiverVersionResponse:
    waiver_id = waiver.id
    _audit(db, waiver, admin, action)
    await db.commit()
    return next(w for w in await list_waivers(db) if w.id == waiver_id)


async def save_waiver_draft(
    db: AsyncSession,
    payload: WaiverWriteRequest,
    *,
    admin: AdminUser,
    waiver_id: uuid.UUID | None = None,
) -> WaiverVersionResponse:
    if waiver_id is None:
        waiver = WaiverVersion(id=uuid.uuid4(), status=_DRAFT)
        db.add(waiver)
    else:
        waiver = await _lock_waiver(db, waiver_id)
        if waiver.status != _DRAFT:
            raise ConflictError("A published waiver cannot be edited. Create a new draft.")
    waiver.title = payload.title
    waiver.body = payload.body
    waiver.guardian_statement = payload.guardian_statement
    return await _finish(db, waiver, admin, "draft_saved")


async def publish_waiver(
    db: AsyncSession, waiver_id: uuid.UUID, *, admin: AdminUser
) -> WaiverVersionResponse:
    """Ask travellers to sign this version from now on. Earlier signatures still count."""
    waiver = await _lock_waiver(db, waiver_id)
    if waiver.status != _DRAFT:
        raise ConflictError("Only a draft can be published.")
    current = await db.scalar(
        select(WaiverVersion).where(WaiverVersion.status == _PUBLISHED).with_for_update()
    )
    try:
        if current is not None:
            current.status = WaiverStatus.RETIRED.value
            # Only one version may be published at a time, so this one must step down first.
            await db.flush()
        waiver.version = (await db.scalar(select(func.max(WaiverVersion.version))) or 0) + 1
        waiver.status = _PUBLISHED
        waiver.published_at = datetime.now(UTC)
        waiver.published_by_admin_id = admin.id
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise ConflictError("Another version was just published. Reload and try again.") from exc
    return await _finish(db, waiver, admin, "published")


async def retire_waiver(
    db: AsyncSession, waiver_id: uuid.UUID, *, admin: AdminUser
) -> WaiverVersionResponse:
    """Stop asking for signatures. Signed copies are kept."""
    waiver = await _lock_waiver(db, waiver_id)
    if waiver.status != _PUBLISHED:
        raise ConflictError("Only the published waiver can be switched off.")
    waiver.status = WaiverStatus.RETIRED.value
    return await _finish(db, waiver, admin, "retired")


async def delete_waiver_draft(db: AsyncSession, waiver_id: uuid.UUID, *, admin: AdminUser) -> None:
    waiver = await _lock_waiver(db, waiver_id)
    if waiver.status != _DRAFT:
        raise ConflictError("Only a draft can be deleted.")
    _audit(db, waiver, admin, "draft_deleted")
    await db.delete(waiver)
    await db.commit()


# --- Signing ----------------------------------------------------------------------------------


def _status_response(
    booking: Booking, waiver: WaiverVersion | None, *, last_day: date
) -> BookingWaiversResponse:
    start = booking.batch.start_date
    return BookingWaiversResponse(
        waiver=WaiverTextSchema.model_validate(waiver) if waiver else None,
        can_sign=(
            waiver is not None
            and booking.status in TRAVELLING_STATUSES
            and today_ist() <= last_day
        ),
        unnamed_seats=max(0, booking.seat_count - len(booking.travelers)),
        travelers=[
            WaiverTravelerStatus(
                traveler_id=t.id,
                full_name=t.full_name,
                signed=t.waiver_signed(start),
                signed_at=t.waiver_signed_at,
                needs_new_signature=(
                    t.waiver_signed_at is not None and not t.waiver_signed(start)
                ),
                is_minor=t.is_minor_on(start),
            )
            for t in booking.travelers
        ],
    )


async def _customer_booking(
    db: AsyncSession,
    reference: str,
    *,
    email: str | None,
    token: str | None,
    for_update: bool = False,
) -> Booking:
    booking = await _load_booking_with_relations(
        db, public_reference=reference, for_update=for_update
    )
    if booking is None or not _is_authorized_for_booking(booking, email=email, lookup_token=token):
        raise NotFoundError("Booking was not found.")
    return booking


async def _staff_booking(
    db: AsyncSession, booking_id: uuid.UUID, *, admin: AdminUser, for_update: bool = False
) -> Booking:
    booking = await _load_booking_with_relations(db, booking_id=booking_id, for_update=for_update)
    if booking is None:
        raise NotFoundError("Booking was not found.")
    await ensure_batch_access(db, admin, booking.batch_id)
    return booking


async def customer_waivers(
    db: AsyncSession, reference: str, *, email: str | None, token: str | None
) -> BookingWaiversResponse:
    booking = await _customer_booking(db, reference, email=email, token=token)
    return _status_response(
        booking, await published_waiver(db), last_day=booking.batch.start_date
    )


async def staff_waivers(
    db: AsyncSession, booking_id: uuid.UUID, *, admin: AdminUser
) -> BookingWaiversResponse:
    booking = await _staff_booking(db, booking_id, admin=admin)
    return _status_response(booking, await published_waiver(db), last_day=booking.batch.end_date)


async def _sign(
    db: AsyncSession,
    booking: Booking,
    traveler_id: uuid.UUID,
    payload: WaiverSignRequest,
    *,
    last_day: date,
    admin: AdminUser | None,
) -> BookingWaiversResponse:
    traveler = next((t for t in booking.travelers if t.id == traveler_id), None)
    if traveler is None:
        raise NotFoundError("Traveller was not found on this booking.")
    if booking.status not in TRAVELLING_STATUSES:
        raise ConflictError("The waiver can be signed once the booking is confirmed.")
    if today_ist() > last_day:
        raise ConflictError("This trek has already started. Ask your trek leader.")
    waiver = await published_waiver(db)
    if waiver is None:
        raise ConflictError("No waiver is needed for this booking.")
    if waiver.id != payload.waiver_id:
        raise ConflictError("The waiver has been updated. Reload the page and read it again.")
    start = booking.batch.start_date
    if traveler.waiver_signed(start):
        raise ConflictError(f"{traveler.full_name} has already signed.")

    is_minor = traveler.is_minor_on(start)
    ask_birth_date = is_minor is None
    if is_minor is None:
        if payload.date_of_birth is None:
            raise AppError(
                f"Enter {traveler.full_name}'s date of birth.",
                status_code=422,
                code="date_of_birth_required",
            )
        is_minor = born_under_18(payload.date_of_birth, start)
    own_name = same_person(payload.signer_name, traveler.full_name)
    if is_minor:
        if not payload.guardian_relationship or not payload.guardian_phone:
            raise AppError(
                f"{traveler.full_name} is under 18. A parent or guardian must sign with their"
                " relationship and phone number.",
                status_code=422,
                code="guardian_required",
            )
        if own_name:
            raise AppError(
                "Enter the parent or guardian's name, not the traveller's.",
                status_code=422,
                code="guardian_required",
            )
    elif not own_name:
        raise AppError(
            f"{traveler.full_name} must sign for themselves, using the name on the booking.",
            status_code=422,
            code="signer_mismatch",
        )

    now = datetime.now(UTC)
    signature = WaiverSignature(
        id=uuid.uuid4(),
        waiver_version_id=waiver.id,
        traveler_id=traveler.id,
        booking_reference=booking.public_reference,
        trip_title=booking.batch.trip.title,
        trek_start_date=start,
        traveler_name=traveler.full_name,
        is_minor=is_minor,
        signer_name=payload.signer_name,
        guardian_relationship=payload.guardian_relationship if is_minor else None,
        guardian_phone=payload.guardian_phone if is_minor else None,
        signature_kind=payload.signature_kind,
        strokes=payload.strokes,
        collected_by_admin_id=admin.id if admin else None,
        signed_at=now,
    )
    db.add(signature)
    if ask_birth_date:
        traveler.dob = payload.date_of_birth
        # Roster editors also write DOB, so open editors must reload.
        bump_roster_revision(booking)
    traveler.waiver_signed_at = now
    traveler.waiver_signed_name = traveler.full_name
    traveler.waiver_signed_as_minor = is_minor
    db.add(
        AuditLog(
            actor_admin_id=admin.id if admin else None,
            action="waiver.signed",
            resource_type="traveler",
            resource_id=str(traveler.id),
            details={
                "booking_reference": booking.public_reference,
                "waiver_version": waiver.version,
                "by_guardian": is_minor,
                "collected_by_staff": admin is not None,
            },
        )
    )
    response_booking_id = booking.id
    await db.commit()
    refreshed = await _load_booking_with_relations(db, booking_id=response_booking_id)
    assert refreshed is not None
    return _status_response(refreshed, await published_waiver(db), last_day=last_day)


async def customer_sign(
    db: AsyncSession,
    reference: str,
    traveler_id: uuid.UUID,
    payload: WaiverSignRequest,
    *,
    email: str | None,
    token: str | None,
    client_ip: str | None,
) -> BookingWaiversResponse:
    settings = get_settings()
    booking_update_rate_limiter.check(
        f"waiver-sign:{client_ip or 'unknown'}",
        max_attempts=settings.booking_update_rate_limit_max_attempts,
        window_seconds=settings.booking_update_rate_limit_window_seconds,
    )
    booking = await _customer_booking(db, reference, email=email, token=token, for_update=True)
    return await _sign(
        db, booking, traveler_id, payload, last_day=booking.batch.start_date, admin=None
    )


async def staff_collect_signature(
    db: AsyncSession,
    booking_id: uuid.UUID,
    traveler_id: uuid.UUID,
    payload: WaiverSignRequest,
    *,
    admin: AdminUser,
) -> BookingWaiversResponse:
    """The traveller signs on a staff member's phone, for example at the meeting point."""
    booking = await _staff_booking(db, booking_id, admin=admin, for_update=True)
    return await _sign(
        db, booking, traveler_id, payload, last_day=booking.batch.end_date, admin=admin
    )


# --- Signed copy ------------------------------------------------------------------------------


def _signature_markup(signature: WaiverSignature) -> str:
    if signature.signature_kind == "TYPED":
        return f"<p class='typed'>{html.escape(signature.signer_name)}</p>"
    lines = "".join(
        f"<polyline points='{' '.join(f'{int(x)},{int(y)}' for x, y in line)}'/>"
        for line in signature.drawing()
    )
    return (
        f"<svg viewBox='0 0 {CANVAS_WIDTH} {CANVAS_HEIGHT}' width='260' height='104'"
        " fill='none' stroke='#0B1F17' stroke-width='6' stroke-linecap='round'"
        f" stroke-linejoin='round'>{lines}</svg>"
    )


def _paragraphs(value: str) -> str:
    return "".join(
        f"<p>{html.escape(part.strip()).replace(chr(10), '<br/>')}</p>"
        for part in value.replace("\r\n", "\n").split("\n\n")
        if part.strip()
    )


def waiver_html(signature: WaiverSignature, waiver: WaiverVersion, *, collected_by: bool) -> str:
    signed_at = signature.signed_at
    if signed_at.tzinfo is None:
        signed_at = signed_at.replace(tzinfo=UTC)
    rows = [
        ("Traveller", signature.traveler_name),
        ("Trek", f"{signature.trip_title}, {signature.trek_start_date:%d %b %Y}"),
        ("Booking", signature.booking_reference),
        ("Signed by", signature.signer_name),
    ]
    if signature.is_minor:
        rows += [
            ("Relationship", signature.guardian_relationship or ""),
            ("Guardian phone", signature.guardian_phone or ""),
        ]
    rows += [
        ("Signed on", f"{signed_at.astimezone(BUSINESS_TZ):%d %b %Y, %I:%M %p} IST"),
        ("How", "On a staff member's device" if collected_by else "On the booking page"),
        ("Signature type", "Drawn" if signature.signature_kind == "DRAWN" else "Typed name"),
    ]
    table = "".join(
        f"<tr><th>{html.escape(k)}</th><td>{html.escape(v)}</td></tr>" for k, v in rows
    )
    guardian = (
        f"<h2>Parent or guardian consent</h2>{_paragraphs(waiver.guardian_statement)}"
        if signature.is_minor
        else ""
    )
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8"/>
<title>{html.escape(waiver.title)}</title><style>
@page {{ size: A4; margin: 16mm; @bottom-right {{ content: counter(page) " / " counter(pages);
  font-size: 8pt; color: #555; }} }}
body {{ font-family: sans-serif; font-size: 10pt; line-height: 1.5; color: #0B1F17; }}
h1 {{ font-size: 16pt; margin: 0; }} h2 {{ font-size: 11pt; margin: 14pt 0 4pt; }}
.version {{ color: #555; margin: 2pt 0 12pt; font-size: 9pt; }}
.sign {{ break-inside: avoid; margin-top: 16pt; border-top: 1pt solid #B8894A; padding-top: 8pt; }}
th {{ text-align: left; padding: 2pt 14pt 2pt 0; font-weight: 600; vertical-align: top; }}
td {{ padding: 2pt 0; }} .typed {{ font-style: italic; font-size: 20pt; margin: 4pt 0; }}
</style></head><body><h1>{html.escape(waiver.title)}</h1>
<p class="version">Version {waiver.version}</p>{_paragraphs(waiver.body)}{guardian}
<div class="sign">{_signature_markup(signature)}<table>{table}</table></div></body></html>"""


async def _signed_pdf(db: AsyncSession, booking: Booking, traveler_id: uuid.UUID) -> bytes:
    traveler: Traveler | None = next((t for t in booking.travelers if t.id == traveler_id), None)
    signature = (
        await db.scalar(
            select(WaiverSignature)
            .where(WaiverSignature.traveler_id == traveler.id)
            .order_by(WaiverSignature.signed_at.desc())
            .limit(1)
        )
        if traveler is not None
        else None
    )
    if signature is None:
        raise NotFoundError("No signed waiver was found for this traveller.")
    waiver = await db.get(WaiverVersion, signature.waiver_version_id)
    assert waiver is not None
    return await _to_pdf(
        waiver_html(signature, waiver, collected_by=signature.collected_by_admin_id is not None)
    )


async def customer_waiver_pdf(
    db: AsyncSession,
    reference: str,
    traveler_id: uuid.UUID,
    *,
    email: str | None,
    token: str | None,
) -> bytes:
    booking = await _customer_booking(db, reference, email=email, token=token)
    return await _signed_pdf(db, booking, traveler_id)


async def staff_waiver_pdf(
    db: AsyncSession, booking_id: uuid.UUID, traveler_id: uuid.UUID, *, admin: AdminUser
) -> bytes:
    booking = await _staff_booking(db, booking_id, admin=admin)
    return await _signed_pdf(db, booking, traveler_id)
