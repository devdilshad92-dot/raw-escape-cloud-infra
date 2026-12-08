"""Admin management of promo codes."""

import uuid
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.exceptions import ConflictError, NotFoundError
from app.models import AdminUser, Booking, PromoCode, Trip
from app.schemas.promo_code import (
    AdminPromoCodeCreateRequest,
    AdminPromoCodeResponse,
    AdminPromoCodeUpdateRequest,
    validate_promo_rules,
)
from app.services.admin_cms import _record_audit
from app.services.pricing import counted_use_condition


def _aware(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value


def _to_response(promo: PromoCode, uses: int) -> AdminPromoCodeResponse:
    return AdminPromoCodeResponse(
        id=promo.id,
        code=promo.code,
        description=promo.description,
        discount_type=promo.discount_type,
        discount_value=promo.discount_value,
        max_discount_inr=promo.max_discount_inr,
        min_seats=promo.min_seats,
        min_subtotal_inr=promo.min_subtotal_inr,
        starts_at=_aware(promo.starts_at),
        ends_at=_aware(promo.ends_at),
        max_uses=promo.max_uses,
        max_uses_per_email=promo.max_uses_per_email,
        is_active=promo.is_active,
        trip_ids=sorted((t.id for t in promo.trips), key=str),
        uses=uses,
        created_at=_aware(promo.created_at) or datetime.now(UTC),
        updated_at=_aware(promo.updated_at) or datetime.now(UTC),
    )


async def _uses_by_promo(db: AsyncSession, promo_ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    if not promo_ids:
        return {}
    rows = await db.execute(
        select(Booking.promo_code_id, func.count(Booking.id))
        .where(Booking.promo_code_id.in_(promo_ids), counted_use_condition(datetime.now(UTC)))
        .group_by(Booking.promo_code_id)
    )
    return {promo_id: int(count) for promo_id, count in rows.all()}


async def _resolve_trips(db: AsyncSession, trip_ids: list[uuid.UUID]) -> list[Trip]:
    unique = set(trip_ids)
    if not unique:
        return []
    found = list((await db.execute(select(Trip).where(Trip.id.in_(unique)))).scalars().all())
    if len(found) != len(unique):
        raise NotFoundError("One or more specified tripIds do not exist.")
    return found


async def _load(db: AsyncSession, promo_id: uuid.UUID) -> PromoCode:
    promo = await db.scalar(
        select(PromoCode)
        .options(selectinload(PromoCode.trips))
        .where(PromoCode.id == promo_id)
        .execution_options(populate_existing=True)
    )
    if promo is None:
        raise NotFoundError("Promo code was not found.")
    return promo


async def list_admin_promo_codes(db: AsyncSession) -> list[AdminPromoCodeResponse]:
    promos = list(
        (
            await db.execute(
                select(PromoCode)
                .options(selectinload(PromoCode.trips))
                .order_by(PromoCode.created_at.desc(), PromoCode.code.asc())
            )
        )
        .scalars()
        .all()
    )
    uses = await _uses_by_promo(db, [p.id for p in promos])
    return [_to_response(p, uses.get(p.id, 0)) for p in promos]


async def create_admin_promo_code(
    db: AsyncSession, payload: AdminPromoCodeCreateRequest, *, admin: AdminUser
) -> AdminPromoCodeResponse:
    if await db.scalar(select(PromoCode.id).where(PromoCode.code == payload.code)) is not None:
        raise ConflictError(f"Promo code '{payload.code}' already exists.")

    trips = await _resolve_trips(db, payload.trip_ids)
    promo = PromoCode(**payload.model_dump(exclude={"trip_ids"}), trips=trips)
    db.add(promo)
    await db.flush()
    _record_audit(
        db,
        admin=admin,
        action="promo_code.created",
        resource_type="promo_code",
        resource_id=str(promo.id),
        details={
            "code": promo.code,
            "discount_type": promo.discount_type,
            "discount_value": promo.discount_value,
        },
    )
    await db.commit()
    return _to_response(await _load(db, promo.id), 0)


async def update_admin_promo_code(
    db: AsyncSession,
    promo_id: uuid.UUID,
    payload: AdminPromoCodeUpdateRequest,
    *,
    admin: AdminUser,
) -> AdminPromoCodeResponse:
    promo = await _load(db, promo_id)
    changes = payload.model_dump(exclude_unset=True)

    try:
        validate_promo_rules(
            discount_type=changes.get("discount_type", promo.discount_type),
            discount_value=changes.get("discount_value", promo.discount_value),
            max_discount_inr=changes.get("max_discount_inr", promo.max_discount_inr),
            starts_at=changes.get("starts_at", _aware(promo.starts_at)),
            ends_at=changes.get("ends_at", _aware(promo.ends_at)),
        )
    except ValueError as exc:
        raise ConflictError(str(exc)) from exc

    if "trip_ids" in changes:
        promo.trips = await _resolve_trips(db, changes.pop("trip_ids"))
    for field, value in changes.items():
        setattr(promo, field, value)

    _record_audit(
        db,
        admin=admin,
        action="promo_code.updated",
        resource_type="promo_code",
        resource_id=str(promo.id),
        details={"code": promo.code, "fields": sorted(payload.model_fields_set)},
    )
    await db.commit()
    promo = await _load(db, promo_id)
    uses = await _uses_by_promo(db, [promo.id])
    return _to_response(promo, uses.get(promo.id, 0))


async def delete_admin_promo_code(
    db: AsyncSession, promo_id: uuid.UUID, *, admin: AdminUser
) -> None:
    promo = await _load(db, promo_id)
    used = await db.scalar(select(func.count(Booking.id)).where(Booking.promo_code_id == promo.id))
    if used:
        raise ConflictError(
            "This promo code has been applied to bookings. Deactivate it instead of deleting."
        )
    code = promo.code
    await db.delete(promo)
    _record_audit(
        db,
        admin=admin,
        action="promo_code.deleted",
        resource_type="promo_code",
        resource_id=str(promo_id),
        details={"code": code},
    )
    await db.commit()
