"""Temporary pauses set from the admin Bookings page."""

from typing import Literal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictError
from app.models import SiteSettings

PauseName = Literal[
    "online_payments_paused",
    "promo_codes_paused",
    "squad_referrals_paused",
    "group_discounts_paused",
    "loyalty_paused",
    "travel_credit_paused",
]

DEFAULT_PAYMENTS_PAUSED_MESSAGE = (
    "Online payment is paused for now. Please contact us to pay another way."
)


async def is_paused(db: AsyncSession, name: PauseName) -> bool:
    column = getattr(SiteSettings, name)
    return bool(await db.scalar(select(column).order_by(SiteSettings.id.asc()).limit(1)))


async def ensure_online_payments_open(db: AsyncSession) -> None:
    """Stop new Razorpay orders. Verification and webhooks never call this, so money already
    paid is always recorded."""
    row = (
        await db.execute(
            select(SiteSettings.online_payments_paused, SiteSettings.online_booking_paused_message)
            .order_by(SiteSettings.id.asc())
            .limit(1)
        )
    ).first()
    if row is not None and row[0]:
        raise ConflictError(row[1] or DEFAULT_PAYMENTS_PAUSED_MESSAGE)
