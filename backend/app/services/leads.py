"""Enquiry leads: capture, scoring, 24h de-duplication, Sheets sync and auto-conversion."""

import hmac
import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import get_settings
from app.core.exceptions import NotFoundError, UnauthorizedError
from app.core.phone import to_e164
from app.core.rate_limit import lead_submit_rate_limiter
from app.integrations.google_sheets.client import post_lead_row
from app.models import (
    AdminUser,
    AuditLog,
    EnquiryLead,
    LeadScore,
    LeadStatus,
    SiteSettings,
    Trip,
)
from app.schemas.leads import (
    AdminLeadResponse,
    AdminLeadUpdateRequest,
    PublicLeadCreateRequest,
    SocialLeadWebhookRequest,
)

logger = logging.getLogger(__name__)

DEDUPE_WINDOW = timedelta(hours=24)
_GROUP_POINTS = {"1": 0, "2-3": 1, "4-6": 2, "7+": 3}
# Campaign and DM channels show more intent than a passive popup.
_CHANNEL_POINTS = {"ENQUIRE_LINK": 1, "INSTAGRAM": 1, "WHATSAPP": 1, "META_AD": 1}
HOT_THRESHOLD = 5
WARM_THRESHOLD = 2
_OPEN_STATUSES = (LeadStatus.NEW.value, LeadStatus.CONTACTED.value)


def score_lead(
    *,
    trip_known: bool,
    preferred_month: int | None,
    group_size: str | None,
    source_channel: str,
) -> str:
    """HOT / WARM / LOW from completeness, group size and channel intent.

    Points: a real trek chosen +2, a month +1, group size 0-3 (1 / 2-3 / 4-6 / 7+), and +1
    for the /enquire funnel or a social DM. HOT at 5+, WARM at 2+, otherwise LOW.
    """
    points = 2 if trip_known else 0
    points += 1 if preferred_month else 0
    points += _GROUP_POINTS.get(group_size or "", 0)
    points += _CHANNEL_POINTS.get(source_channel, 0)
    if points >= HOT_THRESHOLD:
        return LeadScore.HOT.value
    if points >= WARM_THRESHOLD:
        return LeadScore.WARM.value
    return LeadScore.LOW.value


def to_admin_response(lead: EnquiryLead) -> AdminLeadResponse:
    return AdminLeadResponse.model_validate(lead, from_attributes=True)


def sheet_row(lead: EnquiryLead) -> dict[str, Any]:
    return {
        "id": str(lead.id),
        "createdAt": lead.created_at.isoformat() if lead.created_at else None,
        "fullName": lead.full_name,
        "phone": lead.phone,
        "trip": lead.interested_trip_slug,
        "preferredMonth": lead.preferred_month,
        "groupSize": lead.group_size,
        "source": lead.source_channel,
        "sourcePage": lead.source_page,
        "score": lead.lead_score,
        "status": lead.status,
    }


async def _trip_exists(db: AsyncSession, slug: str | None) -> bool:
    if not slug:
        return False
    found = await db.scalar(select(Trip.id).where(Trip.slug == slug, Trip.is_published.is_(True)))
    return found is not None


async def _record_lead(
    db: AsyncSession,
    payload: PublicLeadCreateRequest | SocialLeadWebhookRequest,
    source_channel: str,
) -> tuple[EnquiryLead, bool]:
    """Create a lead, or merge into this phone's lead from the last 24h. True when new."""
    trip_known = await _trip_exists(db, payload.interested_trip_slug)
    trip_slug = payload.interested_trip_slug if trip_known else None
    since = datetime.now(UTC) - DEDUPE_WINDOW
    existing = await db.scalar(
        select(EnquiryLead)
        .where(EnquiryLead.phone == payload.phone, EnquiryLead.created_at >= since)
        .order_by(EnquiryLead.created_at.desc())
        .limit(1)
    )
    if existing is not None:
        # Keep the first answers; only fill gaps, and never downgrade the score.
        existing.full_name = existing.full_name or payload.full_name
        existing.interested_trip_slug = existing.interested_trip_slug or trip_slug
        existing.preferred_month = existing.preferred_month or payload.preferred_month
        existing.group_size = existing.group_size or payload.group_size
        rescored = score_lead(
            trip_known=existing.interested_trip_slug is not None,
            preferred_month=existing.preferred_month,
            group_size=existing.group_size,
            source_channel=source_channel,
        )
        order = [LeadScore.LOW.value, LeadScore.WARM.value, LeadScore.HOT.value]
        if order.index(rescored) > order.index(existing.lead_score):
            existing.lead_score = rescored
        await db.commit()
        return existing, False

    lead = EnquiryLead(
        full_name=payload.full_name,
        phone=payload.phone,
        interested_trip_slug=trip_slug,
        preferred_month=payload.preferred_month,
        group_size=payload.group_size,
        source_channel=source_channel,
        source_page=payload.source_page,
        lead_score=score_lead(
            trip_known=trip_known,
            preferred_month=payload.preferred_month,
            group_size=payload.group_size,
            source_channel=source_channel,
        ),
        status=LeadStatus.NEW.value,
    )
    db.add(lead)
    await db.commit()
    await db.refresh(lead)
    return lead, True


async def _sheets_target(db: AsyncSession) -> str | None:
    settings = await db.scalar(select(SiteSettings).limit(1))
    if settings and settings.enable_google_sheets_sync and settings.google_sheets_webhook_url:
        return settings.google_sheets_webhook_url
    return None


async def create_public_lead(
    db: AsyncSession, payload: PublicLeadCreateRequest, *, client_ip: str | None
) -> tuple[uuid.UUID, str | None]:
    """Store a website lead. Returns the lead id and the Sheets URL to push to (if any)."""
    settings = get_settings()
    lead_submit_rate_limiter.check(
        f"lead:{client_ip or 'unknown'}",
        max_attempts=settings.lead_submit_rate_limit_max_attempts,
        window_seconds=settings.lead_submit_rate_limit_window_seconds,
    )
    channel = payload.campaign_source.upper() if payload.campaign_source else payload.source_channel
    lead, created = await _record_lead(db, payload, channel)
    return lead.id, (await _sheets_target(db)) if created else None


async def create_social_lead(
    db: AsyncSession, payload: SocialLeadWebhookRequest, *, provided_secret: str | None
) -> tuple[uuid.UUID, str | None]:
    """Store a lead from a ManyChat / Meta DM bot after checking the shared secret."""
    settings = await db.scalar(select(SiteSettings).limit(1))
    expected = settings.social_webhook_secret if settings else None
    if (
        not expected
        or not provided_secret
        or not hmac.compare_digest(provided_secret.encode(), expected.encode())
    ):
        raise UnauthorizedError("Invalid webhook secret.")
    lead, created = await _record_lead(db, payload, payload.source_channel)
    return lead.id, (await _sheets_target(db)) if created else None


async def push_lead_to_sheet(
    session_factory: async_sessionmaker[AsyncSession], lead_id: uuid.UUID, webhook_url: str
) -> None:
    """Background task: send one lead to Google Sheets and stamp `google_sheet_synced_at`."""
    async with session_factory() as db:
        lead = await db.get(EnquiryLead, lead_id)
        if lead is None or lead.google_sheet_synced_at is not None:
            return
        if await post_lead_row(webhook_url, sheet_row(lead)):
            lead.google_sheet_synced_at = datetime.now(UTC)
            await db.commit()


async def convert_leads_for_booking(db: AsyncSession, raw_phone: str | None) -> None:
    """Mark open leads with this phone CONVERTED. Runs inside the booking transaction."""
    e164 = to_e164(raw_phone or "")
    if e164 is None:
        return
    await db.execute(
        update(EnquiryLead)
        .where(EnquiryLead.phone == e164, EnquiryLead.status.in_(_OPEN_STATUSES))
        .values(status=LeadStatus.CONVERTED.value, updated_at=datetime.now(UTC))
    )


async def list_admin_leads(
    db: AsyncSession,
    *,
    score: str | None = None,
    status: str | None = None,
    search: str | None = None,
    limit: int = 500,
) -> list[EnquiryLead]:
    stmt = select(EnquiryLead).order_by(EnquiryLead.created_at.desc()).limit(limit)
    if score:
        stmt = stmt.where(EnquiryLead.lead_score == score)
    if status:
        stmt = stmt.where(EnquiryLead.status == status)
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        stmt = stmt.where(
            or_(
                EnquiryLead.full_name.ilike(pattern),
                EnquiryLead.phone.ilike(pattern),
                EnquiryLead.interested_trip_slug.ilike(pattern),
            )
        )
    return list((await db.scalars(stmt)).all())


async def update_admin_lead(
    db: AsyncSession, lead_id: uuid.UUID, payload: AdminLeadUpdateRequest, *, admin: AdminUser
) -> AdminLeadResponse:
    lead = await db.get(EnquiryLead, lead_id)
    if lead is None:
        raise NotFoundError("Lead was not found.")
    changes = payload.model_dump(exclude_unset=True)
    if changes.get("status") is None:
        changes.pop("status", None)
    for field, value in changes.items():
        setattr(lead, field, value)
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="lead.updated",
            resource_type="enquiry_lead",
            resource_id=str(lead.id),
            # Field names only: notes may hold personal details.
            details={"fields": sorted(changes), "status": lead.status},
        )
    )
    await db.commit()
    await db.refresh(lead)
    return to_admin_response(lead)
