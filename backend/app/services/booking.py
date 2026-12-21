import hmac
import logging
import secrets
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import case, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import today_ist
from app.core.config import get_settings
from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.core.rate_limit import (
    booking_rate_limiter,
    booking_update_rate_limiter,
    pricing_quote_rate_limiter,
)
from app.core.security import create_booking_lookup_token, verify_booking_lookup_token
from app.models import (
    TRAVELLING_STATUSES,
    Batch,
    Booking,
    BookingSource,
    BookingStatus,
    BookingStatusHistory,
    SiteSettings,
    Traveler,
)
from app.models.batch import BOOKING_CLOSED_MESSAGE, is_batch_booking_closed
from app.models.trip import is_trip_published_now
from app.schemas.booking import (
    ID_MASK_CHAR,
    BookingBatchSummarySchema,
    BookingCreateRequest,
    BookingReservationResponse,
    BookingStatusHistorySchema,
    CustomerRosterUpdateRequest,
    EmergencyContactsUpdateRequest,
    PriceQuoteRequest,
    PriceQuoteResponse,
    SafetyProfileUpdateRequest,
    TravelerResponseSchema,
)
from app.schemas.public import PickupPointSchema
from app.services.cancellation_policies import policy_snapshot_for
from app.services.customers import link_customer
from app.services.leads import convert_leads_for_booking
from app.services.pauses import is_paused
from app.services.pricing import (
    PromoCodeError,
    advance_total_for,
    calculate_price,
    gear_request_key,
    load_applicable_promo,
    load_applicable_referral,
    payment_split,
    price_gear,
    resolve_seat_pricing,
)
from app.services.public_catalog import clean_packing_list, format_inr
from app.services.roster_revision import bump_roster_revision, check_roster_revision
from app.services.trip_availability import ensure_trip_open_for_booking

logger = logging.getLogger(__name__)

_REFERENCE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
_EXPIRABLE_STATUSES = (BookingStatus.RESERVED.value, BookingStatus.PAYMENT_PENDING.value)
_CANCELLABLE_UNPAID_STATUSES = {
    BookingStatus.PENDING.value,
    BookingStatus.RESERVED.value,
    BookingStatus.PAYMENT_PENDING.value,
    BookingStatus.PAYMENT_FAILED.value,
}

ALLOWED_BOOKING_TRANSITIONS: dict[BookingStatus, set[BookingStatus]] = {
    BookingStatus.PENDING: {
        BookingStatus.RESERVED,
        BookingStatus.PAYMENT_PENDING,
        BookingStatus.CANCELLED,
        BookingStatus.EXPIRED,
    },
    BookingStatus.RESERVED: {
        BookingStatus.PAYMENT_PENDING,
        BookingStatus.CONFIRMED,
        BookingStatus.PAYMENT_FAILED,
        BookingStatus.EXPIRED,
        BookingStatus.CANCELLED,
    },
    BookingStatus.PAYMENT_PENDING: {
        BookingStatus.CONFIRMED,
        BookingStatus.PAYMENT_FAILED,
        BookingStatus.EXPIRED,
        BookingStatus.CANCELLED,
    },
    BookingStatus.CONFIRMED: {
        BookingStatus.COMPLETED,
        BookingStatus.CANCELLED,
        BookingStatus.REFUND_PENDING,
        BookingStatus.REFUNDED,
        BookingStatus.PARTIALLY_REFUNDED,
    },
    BookingStatus.PAYMENT_FAILED: {
        BookingStatus.PAYMENT_PENDING,
        BookingStatus.EXPIRED,
        BookingStatus.CANCELLED,
    },
    BookingStatus.REFUND_PENDING: {
        BookingStatus.REFUNDED,
        BookingStatus.PARTIALLY_REFUNDED,
    },
    BookingStatus.PARTIALLY_REFUNDED: {
        BookingStatus.COMPLETED,
        BookingStatus.CANCELLED,
        BookingStatus.REFUND_PENDING,
        BookingStatus.REFUNDED,
    },
    BookingStatus.COMPLETED: set(),
    BookingStatus.EXPIRED: set(),
    BookingStatus.CANCELLED: set(),
    BookingStatus.REFUNDED: set(),
}


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value


async def _release_batch_reserved_seats(
    db: AsyncSession,
    *,
    batch_id: uuid.UUID,
    seat_count: int,
) -> None:
    """Atomically decrement reserved_seats and reopen FULL batches if seats become available."""
    decremented = case(
        (Batch.reserved_seats >= seat_count, Batch.reserved_seats - seat_count),
        else_=0,
    )
    await db.execute(
        update(Batch)
        .where(Batch.id == batch_id)
        .values(
            reserved_seats=decremented,
            status=case(
                (
                    (Batch.status == "FULL")
                    & (Batch.booked_seats + decremented + Batch.blocked_seats < Batch.total_seats),
                    "OPEN",
                ),
                else_=Batch.status,
            ),
        )
    )


def _split_promo_and_referral(
    promo_code: str | None, referral_code: str | None
) -> tuple[str | None, str | None, bool]:
    """Allow entering `SQUAD-...` codes into either `referralCode` or `promoCode`.

    A booking gets one discount code: a promo code or a squad referral, never both.
    """
    if referral_code:
        if promo_code:
            raise AppError(
                "Use either a promo code or a squad referral code, not both.",
                status_code=422,
                code="discount_codes_conflict",
            )
        return None, referral_code, False
    if promo_code and promo_code.upper().startswith("SQUAD-"):
        return None, promo_code, True
    return promo_code, None, False


async def ensure_squad_referral_code(db: AsyncSession, booking: Booking) -> str | None:
    """Assign a shareable personal squad referral code when confirmed and enabled in settings."""
    if booking.squad_referral_code:
        return booking.squad_referral_code
    settings_row = await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    if settings_row is not None and not settings_row.enable_squad_referrals:
        return None
    for _ in range(5):
        candidate = f"SQUAD-{''.join(secrets.choice(_REFERENCE_ALPHABET) for _ in range(6))}"
        exists = await db.scalar(
            select(Booking.id).where(Booking.squad_referral_code == candidate).limit(1)
        )
        if exists is None:
            booking.squad_referral_code = candidate
            return candidate
    return None


def _generate_public_reference() -> str:
    code = "".join(secrets.choice(_REFERENCE_ALPHABET) for _ in range(10))
    return f"RE-{code}"


def transition_booking_status(
    booking: Booking,
    target_status: BookingStatus,
    *,
    reason: str,
    actor_type: str = "system",
    actor_id: str | None = None,
) -> None:
    """Validate and record a booking status transition in booking_status_history."""
    current = BookingStatus(booking.status)
    if target_status not in ALLOWED_BOOKING_TRANSITIONS[current]:
        raise ConflictError(
            f"Cannot transition booking from {current.value} to {target_status.value}."
        )

    booking.status = target_status.value
    booking.status_history.append(
        BookingStatusHistory(
            from_status=current.value,
            to_status=target_status.value,
            reason=reason,
            actor_type=actor_type,
            actor_id=actor_id,
        )
    )


def _meeting_point(booking: Booking, pickup_points: object) -> PickupPointSchema | None:
    """The trip pickup point this booking boards at, matched by checkout's "name • time"."""
    wanted = {
        " ".join(value.split()).casefold()
        for value in (booking.pickup_point, booking.package_pickup_location)
        if value
    }
    if not wanted or not isinstance(pickup_points, list):
        return None
    for raw in pickup_points:
        if not isinstance(raw, dict):
            continue
        name = " ".join(str(raw.get("name") or "").split())
        time = " ".join(str(raw.get("time") or "").split())
        candidates = {name.casefold(), f"{name} • {time}".casefold()}
        if name and candidates & wanted:
            try:
                return PickupPointSchema.model_validate(raw)
            except ValueError:
                return None
    return None


def mask_id_number(value: str | None) -> str | None:
    """Hide a government ID number except its last few characters (public responses only)."""
    if not value:
        return None
    compact = value.replace(" ", "")
    visible = 4 if len(compact) >= 8 else 2 if len(compact) > 2 else 0
    return ID_MASK_CHAR * (len(compact) - visible) + compact[len(compact) - visible :]


def _keeps_stored_id(value: str | None) -> bool:
    return value is not None and ID_MASK_CHAR in value


def _map_booking_response(
    booking: Booking,
    *,
    include_lookup_token: bool = False,
) -> BookingReservationResponse:
    batch = booking.batch
    trip = batch.trip
    ordered_history = sorted(
        booking.status_history,
        key=lambda item: _as_utc(item.created_at) or datetime.min.replace(tzinfo=UTC),
    )
    return BookingReservationResponse(
        id=str(booking.id),
        public_reference=booking.public_reference,
        roster_revision=booking.roster_revision or 0,
        lookup_token=(
            create_booking_lookup_token(booking.public_reference) if include_lookup_token else None
        ),
        status=booking.status,
        seat_count=booking.seat_count,
        forest_permit_taken=booking.forest_permit_taken,
        unit_price_inr=booking.unit_price_inr,
        subtotal_inr=booking.subtotal_inr,
        group_discount_percent=booking.group_discount_percent,
        group_discount_inr=booking.group_discount_inr,
        promo_code=booking.promo_code,
        promo_discount_inr=booking.promo_discount_inr,
        squad_referral_code=booking.squad_referral_code,
        referral_code_used=booking.referral_code_used,
        referral_discount_inr=booking.referral_discount_inr,
        total_amount_inr=booking.total_amount_inr,
        total_formatted=format_inr(booking.total_amount_inr),
        payment_option=booking.payment_option,
        upfront_amount_inr=booking.upfront_amount_inr,
        upfront_formatted=format_inr(booking.upfront_amount_inr),
        balance_due_inr=booking.balance_due_inr,
        balance_paid_at=_as_utc(booking.balance_paid_at),
        currency=booking.currency,
        lead_name=booking.lead_name,
        lead_email=booking.lead_email,
        lead_phone=booking.lead_phone,
        pickup_point=booking.pickup_point,
        package_id=booking.package_id,
        package_name=booking.package_name,
        package_pickup_location=booking.package_pickup_location,
        gear_addons=booking.gear_addons or [],
        addons_total_inr=booking.addons_total_inr,
        cancellation_charges_inr=booking.cancellation_charges_inr,
        whatsapp_opt_in=booking.whatsapp_opt_in,
        blood_group=booking.blood_group,
        medical_notes=booking.medical_notes,
        waiver_accepted_at=_as_utc(booking.waiver_accepted_at),
        reserved_until=_as_utc(booking.reserved_until),
        confirmed_at=_as_utc(booking.confirmed_at),
        cancelled_at=_as_utc(booking.cancelled_at),
        batch=BookingBatchSummarySchema(
            id=str(batch.id),
            trip_slug=trip.slug,
            trip_title=trip.title,
            batch_code=batch.batch_code,
            start_date=batch.start_date,
            end_date=batch.end_date,
            location_summary=trip.location_summary,
            duration_label=trip.duration_label,
            requires_permit=trip.requires_permit,
        ),
        packing_list=clean_packing_list(trip.packing_list),
        meeting_point=_meeting_point(booking, trip.pickup_points),
        travelers=[
            TravelerResponseSchema(
                id=str(traveler.id),
                full_name=traveler.full_name,
                age=traveler.age,
                dob=traveler.dob,
                gender=traveler.gender,
                phone=traveler.phone,
                id_proof_type=traveler.id_proof_type,
                id_proof_number=mask_id_number(traveler.id_proof_number),
                forest_permit_taken=traveler.forest_permit_taken,
                emergency_contact_name=traveler.emergency_contact_name,
                emergency_contact_phone=traveler.emergency_contact_phone,
                emergency_contact_relationship=traveler.emergency_contact_relationship,
                id_photo_uploaded=traveler.id_photo_uploaded,
            )
            for traveler in booking.travelers
        ],
        status_history=[
            BookingStatusHistorySchema(
                from_status=item.from_status,
                to_status=item.to_status,
                reason=item.reason,
                actor_type=item.actor_type,
                created_at=_as_utc(item.created_at) or datetime.now(UTC),
            )
            for item in ordered_history
        ],
    )


async def _load_booking_with_relations(
    db: AsyncSession,
    *,
    booking_id: uuid.UUID | None = None,
    public_reference: str | None = None,
    idempotency_key: str | None = None,
    for_update: bool = False,
) -> Booking | None:
    stmt = select(Booking).options(
        selectinload(Booking.batch).selectinload(Batch.trip),
        selectinload(Booking.travelers),
        selectinload(Booking.status_history),
    )
    if booking_id is not None:
        stmt = stmt.where(Booking.id == booking_id)
    if public_reference is not None:
        stmt = stmt.where(Booking.public_reference == public_reference)
    if idempotency_key is not None:
        stmt = stmt.where(Booking.idempotency_key == idempotency_key)
    if for_update:
        stmt = stmt.with_for_update().execution_options(populate_existing=True)

    result = await db.execute(stmt)
    return result.scalar_one_or_none()


async def release_expired_reservations(
    db: AsyncSession,
    *,
    now: datetime | None = None,
    batch_id: uuid.UUID | None = None,
    auto_commit: bool = True,
) -> int:
    """
    Idempotently expire stale unpaid reservations and release their held seats.
    Returns the number of bookings transitioned to EXPIRED.
    """
    current_time = now or datetime.now(UTC)
    stmt = (
        select(Booking)
        .options(selectinload(Booking.status_history))
        .where(
            Booking.status.in_(_EXPIRABLE_STATUSES),
            Booking.booking_source == BookingSource.WEBSITE.value,
            Booking.reserved_until.is_not(None),
            Booking.reserved_until <= current_time,
        )
        .with_for_update(skip_locked=True)
    )
    if batch_id is not None:
        stmt = stmt.where(Booking.batch_id == batch_id)

    result = await db.execute(stmt)
    stale_bookings = result.scalars().all()
    if not stale_bookings:
        return 0

    batch_ids = sorted({b.batch_id for b in stale_bookings}, key=str)
    batches_res = await db.execute(select(Batch).where(Batch.id.in_(batch_ids)).with_for_update())
    batches_by_id = {b.id: b for b in batches_res.scalars().all()}

    expired_count = 0
    for booking in stale_bookings:
        if booking.status not in _EXPIRABLE_STATUSES:
            continue

        if booking.batch_id in batches_by_id:
            await _release_batch_reserved_seats(
                db,
                batch_id=booking.batch_id,
                seat_count=booking.seat_count,
            )

        transition_booking_status(
            booking,
            BookingStatus.EXPIRED,
            reason="Temporary seat reservation expired before payment completion.",
            actor_type="system",
        )
        expired_count += 1

    if auto_commit:
        await db.commit()
    else:
        await db.flush()
    return expired_count


DEFAULT_BOOKING_PAUSED_MESSAGE = (
    "Online booking is paused for now. Please contact us to reserve your seats."
)


async def is_online_booking_enabled(db: AsyncSession) -> bool:
    """True when both online booking and online payments are enabled in site settings."""
    row = (
        await db.execute(
            select(
                SiteSettings.online_booking_enabled,
                SiteSettings.online_payments_paused,
            )
            .order_by(SiteSettings.id.asc())
            .limit(1)
        )
    ).first()
    return row is None or bool(row[0] and not row[1])


async def _ensure_online_booking_enabled(db: AsyncSession) -> None:
    row = (
        await db.execute(
            select(
                SiteSettings.online_booking_enabled,
                SiteSettings.online_booking_paused_message,
                SiteSettings.online_payments_paused,
            )
            .order_by(SiteSettings.id.asc())
            .limit(1)
        )
    ).first()
    # A website booking needs an online payment, so pausing payments pauses new holds too.
    if row is None or (row[0] and not row[2]):
        return
    raise ConflictError(row[1] or DEFAULT_BOOKING_PAUSED_MESSAGE)


async def _ensure_hold_allowance(
    db: AsyncSession, *, batch_id: uuid.UUID, email: str, phone: str
) -> None:
    """Stop one customer from keeping many unpaid holds and blocking seats for everyone else."""
    limit = get_settings().max_open_holds_per_customer
    same_email = func.lower(Booking.lead_email) == email.lower()
    same_phone = Booking.lead_phone == phone
    # The departure row is locked, so another checkout cannot allocate a second
    # hold for this lead between this check and the insert.
    open_holds, duplicate = (
        await db.execute(
            select(
                func.count(Booking.id),
                func.count(Booking.id).filter(Booking.batch_id == batch_id, same_email, same_phone),
            ).where(
                or_(same_email, same_phone),
                Booking.status.in_(_EXPIRABLE_STATUSES),
                Booking.reserved_until > datetime.now(UTC),
            )
        )
    ).one()
    if duplicate:
        raise ConflictError(
            "You already have a seat hold for this departure. "
            "Resume or cancel it, or wait for it to expire."
        )
    if (open_holds or 0) >= limit:
        raise ConflictError(
            f"You already have {open_holds} unpaid reservations. Pay for or cancel one first."
        )


async def _create_seat_reservation_core(
    db: AsyncSession,
    payload: BookingCreateRequest,
    *,
    idempotency_key: str | None = None,
    client_ip: str | None = None,
    commit: bool = True,
    allow_reserved_key_prefix: bool = False,
    skip_rate_limit: bool = False,
) -> tuple[BookingReservationResponse, bool]:
    """
    Core atomic seat reservation transaction (SELECT ... FOR UPDATE on batch).
    Callers that wrap this inside an outer transaction pass `commit=False`.
    """
    settings = get_settings()
    if not skip_rate_limit:
        rate_key = f"booking:{client_ip or 'unknown'}"
        booking_rate_limiter.check(
            rate_key,
            max_attempts=settings.booking_rate_limit_max_attempts,
            window_seconds=settings.booking_rate_limit_window_seconds,
        )

    promo_input, referral_input, _ = _split_promo_and_referral(
        payload.promo_code, payload.referral_code
    )
    # Serialize concurrent replays before looking up the idempotency key.
    batch_res = await db.execute(
        select(Batch)
        .options(selectinload(Batch.trip))
        .where(Batch.id == payload.batch_id)
        .with_for_update()
    )
    batch = batch_res.scalar_one_or_none()
    effective_key = idempotency_key or payload.idempotency_key
    if (
        not allow_reserved_key_prefix
        and effective_key
        and effective_key.startswith(("desk:", "import:", "waitlist-offer:"))
    ):
        raise AppError(
            "This idempotency key prefix is reserved.", status_code=422, code="validation_error"
        )
    if effective_key:
        existing = await _load_booking_with_relations(db, idempotency_key=effective_key)
        if existing is not None:
            if (
                existing.batch_id != payload.batch_id
                or existing.seat_count != payload.seat_count
                or existing.promo_code != promo_input
                or existing.referral_code_used != referral_input
                or existing.payment_option != payload.payment_option
                or existing.package_id != payload.package_id
                or existing.lead_email.lower() != payload.lead_email.lower()
                or existing.lead_phone != payload.lead_phone
                or gear_request_key(existing.gear_addons or [])
                != gear_request_key(s.model_dump() for s in payload.gear)
            ):
                raise ConflictError("Idempotency key already used for a different reservation.")
            return _map_booking_response(existing, include_lookup_token=True), False

    await _ensure_online_booking_enabled(db)

    if batch is None or not batch.is_published or not is_trip_published_now(batch.trip):
        raise NotFoundError("Departure batch was not found.")
    ensure_trip_open_for_booking(batch.trip)

    if batch.start_date < today_ist():
        raise ConflictError("This departure batch has already departed.")
    if is_batch_booking_closed(batch):
        raise ConflictError(BOOKING_CLOSED_MESSAGE)
    if batch.status not in {"OPEN", "FULL"}:
        raise ConflictError(f"Batch is currently {batch.status} and not accepting bookings.")

    policy = await policy_snapshot_for(db, batch.trip_id)
    if policy is not None and str(payload.accepted_policy_id) != policy["policy_id"]:
        raise AppError(
            "Please read and accept the cancellation and refund policy before booking.",
            status_code=409,
            code="refund_policy_not_accepted",
        )

    seat_pricing = resolve_seat_pricing(batch, batch.trip, payload.package_id)
    gear = price_gear(batch.trip, payload.gear)

    # Release any expired holds on this batch inside the same locked transaction.
    await release_expired_reservations(db, batch_id=batch.id, auto_commit=False)
    await _ensure_hold_allowance(
        db, batch_id=batch.id, email=payload.lead_email, phone=payload.lead_phone
    )

    # Price inside the locked transaction. The promo row is locked too (batch first, then
    # promo, on every path) so two reservations cannot both take a code's last use.
    promo = None
    if promo_input:
        promo = await load_applicable_promo(
            db,
            promo_input,
            trip_id=batch.trip_id,
            seat_count=payload.seat_count,
            subtotal_inr=seat_pricing.unit_price_inr * payload.seat_count,
            email=payload.lead_email,
            for_update=True,
        )
    referrer_booking = None
    referral_discount_target = 0
    if referral_input:
        referrer_booking, referral_discount_target = await load_applicable_referral(
            db,
            referral_input,
            email=payload.lead_email,
            phone=payload.lead_phone,
        )
    price = calculate_price(
        unit_price_inr=seat_pricing.unit_price_inr,
        seat_count=payload.seat_count,
        trip=batch.trip,
        promo=promo,
        referral_code=referrer_booking.squad_referral_code if referrer_booking else None,
        referral_discount_target=referral_discount_target,
        group_discount_paused=await is_paused(db, "group_discounts_paused"),
    )
    fare_upfront_inr, balance_inr = payment_split(
        payload.payment_option,
        advance_amount_inr=seat_pricing.advance_amount_inr,
        seat_count=payload.seat_count,
        total_inr=price.total_inr,
    )
    # Add-ons are always charged with the first online payment.
    upfront_inr = fare_upfront_inr + gear.total_inr

    # Atomic conditional UPDATE prevents lost updates even on dialects without FOR UPDATE.
    update_res = await db.execute(
        update(Batch)
        .where(
            Batch.id == batch.id,
            Batch.booked_seats + Batch.reserved_seats + Batch.blocked_seats + payload.seat_count
            <= Batch.total_seats,
        )
        .values(
            reserved_seats=Batch.reserved_seats + payload.seat_count,
            status=case(
                (
                    Batch.booked_seats
                    + Batch.reserved_seats
                    + Batch.blocked_seats
                    + payload.seat_count
                    >= Batch.total_seats,
                    "FULL",
                ),
                else_=Batch.status,
            ),
        )
        .returning(Batch.reserved_seats)
    )
    if update_res.first() is None:
        await db.refresh(batch)
        raise ConflictError(f"Only {batch.seats_left} seat(s) remaining for {batch.batch_code}.")

    now = datetime.now(UTC)
    hold_until = now + timedelta(minutes=settings.reservation_hold_minutes)
    package = seat_pricing.package
    package_pickup = package.get("pickup_location") if package else None

    booking = Booking(
        public_reference=_generate_public_reference(),
        batch_id=batch.id,
        idempotency_key=effective_key,
        status=BookingStatus.RESERVED.value,
        seat_count=payload.seat_count,
        unit_price_inr=price.unit_price_inr,
        subtotal_inr=price.subtotal_inr,
        group_discount_percent=price.group_discount_percent,
        group_discount_inr=price.group_discount_inr,
        promo_code_id=promo.id if promo else None,
        promo_code=price.promo_code,
        promo_discount_inr=price.promo_discount_inr,
        referred_by_booking_id=referrer_booking.id if referrer_booking else None,
        referral_code_used=price.referral_code,
        referral_discount_inr=price.referral_discount_inr,
        gear_addons=gear.lines,
        addons_total_inr=gear.total_inr,
        total_amount_inr=price.total_inr + gear.total_inr,
        cancellation_policy_snapshot=policy,
        cancellation_policy_accepted_at=datetime.now(UTC) if policy else None,
        payment_option=payload.payment_option,
        upfront_amount_inr=upfront_inr,
        balance_due_inr=balance_inr,
        currency="INR",
        lead_name=payload.lead_name,
        lead_email=payload.lead_email,
        lead_phone=payload.lead_phone,
        # A package that names its own pickup decides where this booking boards.
        pickup_point=package_pickup or payload.pickup_point,
        package_id=package["id"] if package else None,
        package_name=package["name"] if package else None,
        package_pickup_location=package_pickup,
        whatsapp_opt_in=payload.whatsapp_opt_in,
        reserved_until=hold_until,
        pass_access_token=secrets.token_urlsafe(24),
        notes=payload.notes,
    )

    for traveler in payload.travelers:
        booking.travelers.append(
            Traveler(
                full_name=traveler.full_name,
                age=traveler.age,
                dob=traveler.dob,
                gender=traveler.gender,
                phone=traveler.phone,
                id_proof_type=traveler.id_proof_type,
                id_proof_number=traveler.id_proof_number,
                emergency_contact_name=traveler.emergency_contact_name,
                emergency_contact_phone=traveler.emergency_contact_phone,
                emergency_contact_relationship=traveler.emergency_contact_relationship,
                medical_notes=traveler.medical_notes,
            )
        )

    booking.status_history.append(
        BookingStatusHistory(
            from_status=None,
            to_status=BookingStatus.RESERVED.value,
            reason=f"Reserved {payload.seat_count} seat(s) for checkout.",
            actor_type="customer",
        )
    )

    db.add(booking)
    await link_customer(db, booking)
    converted_lead_ids = await convert_leads_for_booking(
        db,
        booking.lead_phone,
        customer_id=booking.customer_id,
        trip_slug=batch.trip.slug,
    )
    if len(converted_lead_ids) == 1:
        booking.enquiry_lead_id = converted_lead_ids[0]
    if commit:
        await db.commit()
    else:
        await db.flush()

    loaded = await _load_booking_with_relations(db, booking_id=booking.id)
    assert loaded is not None
    return _map_booking_response(loaded, include_lookup_token=True), True


async def create_seat_reservation(
    db: AsyncSession,
    payload: BookingCreateRequest,
    *,
    idempotency_key: str | None = None,
    client_ip: str | None = None,
) -> tuple[BookingReservationResponse, bool]:
    """
    Atomically reserve seats on a batch using row-level locking (SELECT ... FOR UPDATE).
    Returns `(response, created)` where `created=False` indicates idempotent replay.
    """
    return await _create_seat_reservation_core(
        db,
        payload,
        idempotency_key=idempotency_key,
        client_ip=client_ip,
        commit=True,
    )


async def quote_booking_price(
    db: AsyncSession,
    payload: PriceQuoteRequest,
    *,
    client_ip: str | None = None,
) -> PriceQuoteResponse:
    """Return the checkout price breakdown without reserving anything.

    An inapplicable promo code does not fail the request: the breakdown is returned without
    it and `promoError` says why. The reservation re-checks everything under lock.
    """
    settings = get_settings()
    pricing_quote_rate_limiter.check(
        f"quote:{client_ip or 'unknown'}",
        max_attempts=settings.pricing_quote_rate_limit_max_attempts,
        window_seconds=settings.pricing_quote_rate_limit_window_seconds,
    )

    batch = (
        await db.execute(
            select(Batch).options(selectinload(Batch.trip)).where(Batch.id == payload.batch_id)
        )
    ).scalar_one_or_none()
    if batch is None or not batch.is_published or not is_trip_published_now(batch.trip):
        raise NotFoundError("Departure batch was not found.")
    ensure_trip_open_for_booking(batch.trip)
    seat_pricing = resolve_seat_pricing(batch, batch.trip, payload.package_id)
    gear = price_gear(batch.trip, payload.gear)

    promo_input, referral_input, referral_via_promo = _split_promo_and_referral(
        payload.promo_code, payload.referral_code
    )
    promo = None
    promo_error = None
    if promo_input:
        try:
            promo = await load_applicable_promo(
                db,
                promo_input,
                trip_id=batch.trip_id,
                seat_count=payload.seat_count,
                subtotal_inr=seat_pricing.unit_price_inr * payload.seat_count,
            )
        except PromoCodeError as exc:
            promo_error = exc.message

    referrer_booking = None
    referral_discount_target = 0
    referral_error = None
    if referral_input:
        try:
            referrer_booking, referral_discount_target = await load_applicable_referral(
                db, referral_input
            )
        except PromoCodeError as exc:
            referral_error = exc.message
            if referral_via_promo:
                promo_error = exc.message

    group_paused = await is_paused(db, "group_discounts_paused")
    price = calculate_price(
        unit_price_inr=seat_pricing.unit_price_inr,
        seat_count=payload.seat_count,
        trip=batch.trip,
        promo=promo,
        referral_code=referrer_booking.squad_referral_code if referrer_booking else None,
        referral_discount_target=referral_discount_target,
        group_discount_paused=group_paused,
    )
    advance_total = advance_total_for(
        seat_pricing.advance_amount_inr, price.seat_count, price.total_inr
    )
    package = seat_pricing.package
    payable_inr = price.total_inr + gear.total_inr
    return PriceQuoteResponse(
        batch_id=str(batch.id),
        seat_count=price.seat_count,
        package_id=package["id"] if package else None,
        package_name=package["name"] if package else None,
        unit_price_inr=price.unit_price_inr,
        subtotal_inr=price.subtotal_inr,
        group_discount_percent=price.group_discount_percent,
        group_discount_inr=price.group_discount_inr,
        group_discount_min_seats=(
            None if group_paused else batch.trip.group_discount_min_seats
        ),
        promo_code=price.promo_code,
        promo_discount_inr=price.promo_discount_inr,
        promo_error=promo_error,
        referral_code=price.referral_code,
        referral_discount_inr=price.referral_discount_inr,
        referral_error=referral_error,
        gear_addons=gear.lines,
        addons_total_inr=gear.total_inr,
        fare_total_inr=price.total_inr,
        total_inr=payable_inr,
        total_formatted=format_inr(payable_inr),
        advance_amount_inr=seat_pricing.advance_amount_inr,
        advance_total_inr=(advance_total + gear.total_inr if advance_total is not None else None),
        balance_after_advance_inr=(
            price.total_inr - advance_total if advance_total is not None else None
        ),
    )


def _is_authorized_for_booking(
    booking: Booking,
    *,
    email: str | None,
    lookup_token: str | None,
) -> bool:
    if lookup_token:
        if verify_booking_lookup_token(lookup_token, booking.public_reference):
            return True
        if booking.pass_access_token and hmac.compare_digest(
            lookup_token, booking.pass_access_token
        ):
            return True
    return bool(email and email.strip().lower() == booking.lead_email.lower())


async def get_booking_by_reference(
    db: AsyncSession,
    public_reference: str,
    *,
    email: str | None = None,
    lookup_token: str | None = None,
) -> BookingReservationResponse:
    """Lookup booking details only after verifying ownership via email or lookup token."""
    booking = await _load_booking_with_relations(db, public_reference=public_reference)
    if booking is None or not _is_authorized_for_booking(
        booking, email=email, lookup_token=lookup_token
    ):
        raise NotFoundError("Booking was not found.")
    return _map_booking_response(booking, include_lookup_token=False)


async def cancel_booking_reservation(
    db: AsyncSession,
    public_reference: str,
    *,
    email: str | None = None,
    lookup_token: str | None = None,
    reason: str | None = None,
) -> BookingReservationResponse:
    """Cancel an unpaid reservation and release its held seats back to the batch."""
    booking = await _load_booking_with_relations(
        db, public_reference=public_reference, for_update=True
    )
    if booking is None or not _is_authorized_for_booking(
        booking, email=email, lookup_token=lookup_token
    ):
        raise NotFoundError("Booking was not found.")

    if booking.status not in _CANCELLABLE_UNPAID_STATUSES:
        raise ConflictError(
            f"Booking in status {booking.status} cannot be cancelled via public reservation cancel."
        )

    batch_res = await db.execute(
        select(Batch).where(Batch.id == booking.batch_id).with_for_update()
    )
    batch = batch_res.scalar_one_or_none()
    if batch is not None and booking.status in {
        BookingStatus.RESERVED.value,
        BookingStatus.PAYMENT_PENDING.value,
    }:
        await _release_batch_reserved_seats(
            db,
            batch_id=batch.id,
            seat_count=booking.seat_count,
        )

    booking.cancelled_at = datetime.now(UTC)
    transition_booking_status(
        booking,
        BookingStatus.CANCELLED,
        reason=reason or "Cancelled by customer before payment.",
        actor_type="customer",
    )
    await db.commit()

    refreshed = await _load_booking_with_relations(db, booking_id=booking.id)
    assert refreshed is not None
    return _map_booking_response(refreshed, include_lookup_token=False)


async def update_safety_profile(
    db: AsyncSession,
    public_reference: str,
    payload: SafetyProfileUpdateRequest,
    *,
    email: str | None,
    lookup_token: str | None,
    client_ip: str | None,
) -> BookingReservationResponse:
    """Save emergency contact, blood group, medical notes, waiver, and co-traveler details."""
    settings = get_settings()
    booking_update_rate_limiter.check(
        f"booking-update:{client_ip or 'unknown'}",
        max_attempts=settings.booking_update_rate_limit_max_attempts,
        window_seconds=settings.booking_update_rate_limit_window_seconds,
    )
    booking = await _load_booking_with_relations(
        db, public_reference=public_reference, for_update=True
    )
    if booking is None or not _is_authorized_for_booking(
        booking, email=email, lookup_token=lookup_token
    ):
        raise NotFoundError("Booking was not found.")
    if booking.status not in _ROSTER_EDITABLE_STATUSES:
        raise ConflictError("Safety profile can only be updated on active bookings.")
    if booking.batch.start_date < today_ist():
        raise ConflictError("This trek has already started. Message us to update safety details.")

    booking.blood_group = payload.blood_group
    cleaned_notes = payload.medical_notes.strip() if payload.medical_notes else None
    booking.medical_notes = cleaned_notes or None
    if payload.waiver_accepted:
        if booking.waiver_accepted_at is None:
            booking.waiver_accepted_at = datetime.now(UTC)
    else:
        booking.waiver_accepted_at = None

    # Also covers an empty traveller list: the lead's contact and notes are still written.
    check_roster_revision(booking, payload.expected_roster_revision)
    bump_roster_revision(booking)
    travelers_by_id = {t.id: t for t in booking.travelers}
    for item in payload.travelers:
        traveler = travelers_by_id.get(item.traveler_id)
        if traveler is None:
            raise NotFoundError("Traveller was not found on this booking.")
        traveler.full_name = item.full_name
        if item.phone is not None:
            traveler.phone = item.phone.strip() or traveler.phone
        traveler.age = item.age
        traveler.dob = item.dob
        traveler.id_proof_type = item.id_proof_type
        if not _keeps_stored_id(item.id_proof_number):
            traveler.id_proof_number = item.id_proof_number

    # Only the lead's own contact: the others may have different people to call.
    for lead in booking.travelers[:1]:
        lead.emergency_contact_name = payload.emergency_contact_name
        lead.emergency_contact_phone = payload.emergency_contact_phone
        lead.emergency_contact_relationship = payload.emergency_contact_relationship
        lead.medical_notes = booking.medical_notes

    await db.commit()
    refreshed = await _load_booking_with_relations(db, booking_id=booking.id)
    assert refreshed is not None
    return _map_booking_response(refreshed, include_lookup_token=False)


async def update_emergency_contacts(
    db: AsyncSession,
    public_reference: str,
    payload: EmergencyContactsUpdateRequest,
    *,
    email: str | None,
    lookup_token: str | None,
    client_ip: str | None,
) -> BookingReservationResponse:
    """Let the booking owner add emergency contacts to a confirmed booking before departure."""
    settings = get_settings()
    booking_update_rate_limiter.check(
        f"booking-update:{client_ip or 'unknown'}",
        max_attempts=settings.booking_update_rate_limit_max_attempts,
        window_seconds=settings.booking_update_rate_limit_window_seconds,
    )
    booking = await _load_booking_with_relations(
        db, public_reference=public_reference, for_update=True
    )
    if booking is None or not _is_authorized_for_booking(
        booking, email=email, lookup_token=lookup_token
    ):
        raise NotFoundError("Booking was not found.")
    if booking.status not in TRAVELLING_STATUSES:
        raise ConflictError("Emergency contacts can be added once the booking is confirmed.")
    if booking.batch.start_date <= today_ist():
        raise ConflictError("This trek has already started. Message us to update contacts.")

    # The safety profile rewrites the lead's contact, so it must not save over this.
    bump_roster_revision(booking)
    travelers = {traveler.id: traveler for traveler in booking.travelers}
    for contact in payload.contacts:
        traveler = travelers.get(contact.traveler_id)
        if traveler is None:
            raise NotFoundError("Traveller was not found on this booking.")
        traveler.emergency_contact_name = contact.name
        traveler.emergency_contact_phone = contact.phone
        traveler.emergency_contact_relationship = contact.relationship
    await db.commit()
    # Never log the contact details themselves.
    logger.info(
        "Emergency contacts updated for booking %s (%d travellers)",
        booking.public_reference,
        len(payload.contacts),
    )

    refreshed = await _load_booking_with_relations(db, booking_id=booking.id)
    assert refreshed is not None
    return _map_booking_response(refreshed, include_lookup_token=False)


_ROSTER_EDITABLE_STATUSES = TRAVELLING_STATUSES | {BookingStatus.RESERVED.value}


async def update_customer_roster(
    db: AsyncSession,
    public_reference: str,
    payload: CustomerRosterUpdateRequest,
    *,
    share_token: str | None,
    client_ip: str | None,
) -> BookingReservationResponse:
    """Let a customer add or edit co-travellers via the booking share link.

    Authorized only by the signed lookup token or the booking's random pass token (never
    by email alone). Only names, DOB and ID proof can change; permit status, payment,
    capacity and referral fields are not part of the payload. ID numbers are never logged.
    """
    settings = get_settings()
    booking_update_rate_limiter.check(
        f"booking-update:{client_ip or 'unknown'}",
        max_attempts=settings.booking_update_rate_limit_max_attempts,
        window_seconds=settings.booking_update_rate_limit_window_seconds,
    )
    booking = await _load_booking_with_relations(
        db, public_reference=public_reference, for_update=True
    )
    if (
        booking is None
        or not share_token
        or not _is_authorized_for_booking(booking, email=None, lookup_token=share_token)
    ):
        raise NotFoundError("Booking was not found.")
    if booking.status not in _ROSTER_EDITABLE_STATUSES:
        raise ConflictError("The traveller roster can only be edited on an active booking.")
    if booking.batch.start_date <= today_ist():
        raise ConflictError("This trek has already started. Message us to update travellers.")
    check_roster_revision(booking, payload.expected_roster_revision)
    bump_roster_revision(booking)

    existing = {t.id: t for t in booking.travelers}
    seen: set[uuid.UUID] = set()
    new_rows = 0
    for item in payload.travelers:
        if item.traveler_id is None:
            new_rows += 1
            continue
        if item.traveler_id not in existing or item.traveler_id in seen:
            raise NotFoundError("Traveller was not found on this booking.")
        seen.add(item.traveler_id)
    from app.services.invitations import pending_invitation_count

    named = len(existing)
    pending = await pending_invitation_count(db, booking.id, datetime.now(UTC))
    if named + new_rows + pending > booking.seat_count:
        raise ConflictError(
            f"This booking has {booking.seat_count} seat(s): {named} named and {pending} "
            "waiting on invitation links. Revoke a link or add seats first."
        )

    for item in payload.travelers:
        if item.traveler_id is None:
            if _keeps_stored_id(item.id_proof_number):
                raise AppError("Enter the full ID number for new travellers.", status_code=422)
            booking.travelers.append(
                Traveler(
                    full_name=item.full_name,
                    dob=item.dob,
                    id_proof_type=item.id_proof_type,
                    id_proof_number=item.id_proof_number,
                )
            )
            continue
        traveler = existing[item.traveler_id]
        traveler.full_name = item.full_name
        traveler.dob = item.dob
        traveler.id_proof_type = item.id_proof_type
        if not _keeps_stored_id(item.id_proof_number):
            traveler.id_proof_number = item.id_proof_number

    await db.commit()
    logger.info(
        "Customer roster updated for booking %s (%d rows, %d new)",
        booking.public_reference,
        len(payload.travelers),
        new_rows,
    )
    refreshed = await _load_booking_with_relations(db, booking_id=booking.id)
    assert refreshed is not None
    return _map_booking_response(refreshed, include_lookup_token=False)
