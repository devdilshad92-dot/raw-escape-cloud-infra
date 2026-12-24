"""Message templates, messaging log, manual campaigns, and public marketing opt-out."""

import json
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import String, and_, case, cast, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.core.config import get_settings
from app.core.exceptions import AppError, ConflictError, ForbiddenError, NotFoundError
from app.core.search import like_pattern
from app.core.security import create_marketing_opt_out_token, verify_marketing_opt_out_token
from app.models import (
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    BookingStatus,
    Campaign,
    CampaignStatus,
    Customer,
    EnquiryLead,
    MessageChannel,
    MessageLog,
    MessageStatus,
    MessageTemplate,
    MessageTemplateKind,
)
from app.schemas.customers import CustomerMessageItem
from app.schemas.messaging import (
    CampaignCreateRequest,
    CampaignPreviewResponse,
    CampaignRecipientItem,
    CampaignRecipientsResponse,
    CampaignResponse,
    CampaignSegmentSchema,
    CampaignUpdateRequest,
    MarketingOptOutResponse,
    MessageLogCreateRequest,
    MessageLogResponse,
    MessageTemplateCreateRequest,
    MessageTemplateResponse,
    MessageTemplateUpdateRequest,
    validate_template_body,
)
from app.services.batch_access import ensure_batch_access, is_batch_scoped
from app.services.follow_up_consent import (
    ABANDONED_CHECKOUT_STATUSES,
    BOOKING_REMINDER_PURPOSES,
    booking_follow_up_block,
    booking_reminder_block,
    customer_follow_up_block,
)

_TRIP_STATUSES = (
    BookingStatus.CONFIRMED.value,
    BookingStatus.COMPLETED.value,
    BookingStatus.PARTIALLY_REFUNDED.value,
)
_OPT_OUT_SUCCESS_MESSAGE = "You have been unsubscribed from marketing messages."


def _build_opt_out_url(customer_id: uuid.UUID) -> str:
    token = create_marketing_opt_out_token(customer_id)
    base = (get_settings().public_site_url or "").rstrip("/")
    return f"{base}/unsubscribe#{token}" if base else f"/unsubscribe#{token}"


# ---------------------------------------------------------------------------
# Message Templates
# ---------------------------------------------------------------------------


async def list_message_templates(
    db: AsyncSession,
    *,
    kind: str | None = None,
    active_only: bool = False,
    language: str | None = None,
) -> list[MessageTemplateResponse]:
    stmt = select(MessageTemplate).order_by(MessageTemplate.kind.asc(), MessageTemplate.name.asc())
    if kind:
        stmt = stmt.where(MessageTemplate.kind == kind)
    if language:
        stmt = stmt.where(MessageTemplate.language == language)
    if active_only:
        stmt = stmt.where(MessageTemplate.is_active.is_(True))
    rows = (await db.execute(stmt)).scalars().all()
    return [MessageTemplateResponse.model_validate(r) for r in rows]


async def create_message_template(
    db: AsyncSession, payload: MessageTemplateCreateRequest, *, admin: AdminUser
) -> MessageTemplateResponse:
    row = MessageTemplate(
        name=payload.name,
        kind=payload.kind,
        body=payload.body,
        language=payload.language,
        is_active=payload.is_active,
    )
    db.add(row)
    await db.flush()
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="message_template.created",
            resource_type="message_template",
            resource_id=str(row.id),
            details={"name": row.name, "kind": row.kind, "language": row.language},
        )
    )
    await db.commit()
    await db.refresh(row)
    return MessageTemplateResponse.model_validate(row)


async def _template_in_use(db: AsyncSession, template_id: uuid.UUID) -> bool:
    found = await db.scalar(
        select(Campaign.id)
        .where(
            Campaign.template_id == template_id,
            Campaign.status != CampaignStatus.DONE.value,
        )
        .limit(1)
    )
    return found is not None


async def update_message_template(
    db: AsyncSession,
    template_id: uuid.UUID,
    payload: MessageTemplateUpdateRequest,
    *,
    admin: AdminUser,
) -> MessageTemplateResponse:
    row = await db.get(MessageTemplate, template_id)
    if row is None:
        raise NotFoundError("Message template was not found.")
    changes = payload.model_dump(exclude_unset=True)
    next_kind = changes.get("kind", row.kind)
    next_body = changes.get("body", row.body)
    try:
        validate_template_body(next_kind, next_body)
    except ValueError as exc:
        raise AppError(str(exc), status_code=422, code="validation_error") from exc
    if next_kind != row.kind and await _template_in_use(db, row.id):
        raise ConflictError("A campaign uses this template, so its category cannot change.")
    for field, value in changes.items():
        setattr(row, field, value)
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="message_template.updated",
            resource_type="message_template",
            resource_id=str(row.id),
            details={"fields": sorted(changes.keys())},
        )
    )
    await db.commit()
    await db.refresh(row)
    return MessageTemplateResponse.model_validate(row)


async def delete_message_template(
    db: AsyncSession, template_id: uuid.UUID, *, admin: AdminUser
) -> None:
    row = await db.get(MessageTemplate, template_id)
    if row is None:
        raise NotFoundError("Message template was not found.")
    if await _template_in_use(db, row.id):
        raise ConflictError("An unfinished campaign uses this template. Finish it first.")
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="message_template.deleted",
            resource_type="message_template",
            resource_id=str(row.id),
            details={"name": row.name, "kind": row.kind},
        )
    )
    await db.delete(row)
    await db.commit()


# ---------------------------------------------------------------------------
# Message Log (body is never stored)
# ---------------------------------------------------------------------------


async def _check_booking_follow_up(db: AsyncSession, payload: MessageLogCreateRequest) -> None:
    """Refuse a booking follow-up that is no longer due or that the traveller did not agree to."""
    from app.services.customers import resolve_active_customer

    # Share locks: an opt-out or a payment arriving now is either seen here or waits.
    booking = await db.get(
        Booking, payload.booking_id, with_for_update={"read": True}, populate_existing=True
    )
    if booking is None:
        raise NotFoundError("Booking was not found.")
    if payload.purpose == "ABANDONED_CHECKOUT":
        if booking.status not in ABANDONED_CHECKOUT_STATUSES:
            raise ConflictError(
                "This booking is no longer waiting for payment.", code="follow_up_not_due"
            )
    elif booking.status not in _TRIP_STATUSES:
        raise ConflictError("This booking is not active.", code="follow_up_not_due")
    elif payload.purpose in BOOKING_REMINDER_PURPOSES:
        await _check_reminder_due(db, booking, payload.purpose)
    customer = None
    if booking.customer_id is not None:
        customer = await db.get(
            Customer, booking.customer_id, with_for_update={"read": True}, populate_existing=True
        )
        if customer is not None and customer.merged_into_id is not None:
            survivor = await resolve_active_customer(db, customer)
            customer = await db.get(
                Customer, survivor.id, with_for_update={"read": True}, populate_existing=True
            )
    if payload.purpose in BOOKING_REMINDER_PURPOSES:
        block = booking_reminder_block(booking, customer)
    else:
        block = booking_follow_up_block(booking, customer)
    if block is not None:
        raise ConflictError(block, code="no_whatsapp_consent")


async def _check_reminder_due(db: AsyncSession, booking: Booking, purpose: str) -> None:
    """A reminder is refused once there is nothing left to remind about."""
    from app.services.departures import booking_details_missing

    batch = await db.get(Batch, booking.batch_id)
    if batch is None or batch.start_date < today_ist():
        raise ConflictError("This departure has already started.", code="follow_up_not_due")
    if purpose == "BALANCE_REMINDER" and booking.balance_due_inr <= 0:
        raise ConflictError("This booking has nothing left to pay.", code="follow_up_not_due")
    if purpose == "ROSTER_REMINDER":
        await db.refresh(booking, ["travelers"])
        if booking_details_missing(booking) == 0:
            raise ConflictError(
                "Every traveller's details are complete.", code="follow_up_not_due"
            )


async def _check_message_target(
    db: AsyncSession, payload: MessageLogCreateRequest, *, admin: AdminUser
) -> uuid.UUID | None:
    """Check access and links before logging; returns the customer the message belongs to."""
    customer_id = payload.customer_id
    if payload.purpose is not None and is_batch_scoped(admin):
        raise ForbiddenError("Follow-ups are sent by operations.")
    if is_batch_scoped(admin) and payload.booking_id is None:
        raise ForbiddenError("Leaders can message only travellers on their own departures.")
    if payload.booking_id is not None:
        booking = await db.get(Booking, payload.booking_id)
        if booking is None:
            raise NotFoundError("Booking was not found.")
        await ensure_batch_access(db, admin, booking.batch_id)
        customer_id = booking.customer_id
    elif payload.lead_id is not None:
        lead = await db.get(EnquiryLead, payload.lead_id)
        if lead is None:
            raise NotFoundError("Lead was not found.")
        customer_id = lead.customer_id
    elif customer_id is not None:
        # Locked so an opt-out arriving now is either seen here or waits for this message.
        customer = await db.get(Customer, customer_id, with_for_update=True, populate_existing=True)
        if customer is None:
            raise NotFoundError("Customer was not found.")
        if payload.campaign_id is not None and (
            not customer.marketing_consent or customer.merged_into_id is not None
        ):
            raise ConflictError("This customer has opted out since the list was loaded.")
        if payload.purpose == "INACTIVE_CUSTOMER":
            block = customer_follow_up_block(customer)
            if block is not None:
                raise ConflictError(block, code="no_marketing_consent")
    if payload.purpose in ("ABANDONED_CHECKOUT", "REVIEW_REQUEST", *BOOKING_REMINDER_PURPOSES):
        await _check_booking_follow_up(db, payload)
    if payload.template_id is not None and (
        await db.get(MessageTemplate, payload.template_id) is None
    ):
        raise NotFoundError("Message template was not found.")
    if payload.campaign_id is not None:
        campaign = await db.get(Campaign, payload.campaign_id)
        if campaign is None:
            raise NotFoundError("Campaign was not found.")
        if campaign.status != CampaignStatus.ACTIVE.value:
            raise ConflictError("Set the campaign to active before sending.")
    return customer_id


async def list_customer_messages(
    db: AsyncSession, customer_ids: list[uuid.UUID], *, limit: int = 20
) -> list[CustomerMessageItem]:
    rows = (
        await db.execute(
            select(
                MessageLog,
                MessageTemplate.name,
                Campaign.name,
                AdminUser.full_name,
                AdminUser.is_hidden,
            )
            .outerjoin(MessageTemplate, MessageTemplate.id == MessageLog.template_id)
            .outerjoin(Campaign, Campaign.id == MessageLog.campaign_id)
            .outerjoin(AdminUser, AdminUser.id == MessageLog.created_by)
            .where(MessageLog.customer_id.in_(customer_ids))
            .order_by(MessageLog.created_at.desc(), MessageLog.id.desc())
            .limit(limit)
        )
    ).all()
    return [
        CustomerMessageItem(
            id=row.id,
            channel=row.channel,
            status=row.status,
            template_name=template_name,
            campaign_name=campaign_name,
            # The hidden platform admin is never named.
            sent_by=None if hidden else sent_by,
            created_at=row.created_at,
            purpose=row.purpose,
            delivery_status=row.delivery_status,
            delivery_updated_at=row.delivery_updated_at,
        )
        for row, template_name, campaign_name, sent_by, hidden in rows
    ]


async def log_manual_message_open(
    db: AsyncSession, payload: MessageLogCreateRequest, *, admin: AdminUser
) -> MessageLogResponse:
    customer_id = await _check_message_target(db, payload, admin=admin)
    row = MessageLog(
        customer_id=customer_id,
        booking_id=payload.booking_id,
        lead_id=payload.lead_id,
        template_id=payload.template_id,
        campaign_id=payload.campaign_id,
        channel=MessageChannel.WHATSAPP_MANUAL.value,
        status=MessageStatus.OPENED.value,
        purpose=payload.purpose,
        created_by=admin.id,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return MessageLogResponse.model_validate(row)


# ---------------------------------------------------------------------------
# Campaigns & single-source-of-truth recipient query
# ---------------------------------------------------------------------------


def build_campaign_recipients_query(segment: CampaignSegmentSchema) -> tuple[Any, Any]:
    """Single server-side filter enforcing marketing_consent=true AND merged_into_id IS NULL.

    Returns (selectable_statement, agg_subquery).
    """
    agg = (
        select(
            Booking.customer_id.label("customer_id"),
            func.sum(
                case((Booking.status == BookingStatus.COMPLETED.value, 1), else_=0)
            ).label("trips_completed"),
            func.max(
                case(
                    (
                        and_(
                            Booking.status.in_(_TRIP_STATUSES),
                            # An upcoming trip is not the customer's last trip yet.
                            Batch.start_date <= today_ist(),
                        ),
                        Batch.start_date,
                    ),
                    else_=None,
                )
            ).label("last_trip_date"),
        )
        .join(Batch, Batch.id == Booking.batch_id)
        .where(Booking.customer_id.is_not(None))
        .group_by(Booking.customer_id)
        .subquery()
    )

    filters: list[Any] = [
        Customer.marketing_consent.is_(True),
        Customer.merged_into_id.is_(None),
    ]

    if segment.tags:
        tag_clauses = [
            func.lower(cast(Customer.tags, String)).like(
                like_pattern(json.dumps(t.lower())), escape="\\"
            )
            for t in segment.tags
        ]
        filters.append(or_(*tag_clauses))

    if segment.min_completed_trips is not None and segment.min_completed_trips > 0:
        filters.append(func.coalesce(agg.c.trips_completed, 0) >= segment.min_completed_trips)

    if segment.last_trip_before is not None:
        filters.append(agg.c.last_trip_date.is_not(None))
        filters.append(agg.c.last_trip_date <= segment.last_trip_before)

    if segment.last_trip_after is not None:
        filters.append(agg.c.last_trip_date.is_not(None))
        filters.append(agg.c.last_trip_date >= segment.last_trip_after)

    if segment.trip_ids:
        trip_sub = (
            select(Booking.customer_id)
            .join(Batch, Batch.id == Booking.batch_id)
            .where(
                Booking.customer_id.is_not(None),
                Batch.trip_id.in_(segment.trip_ids),
                Booking.status.in_(_TRIP_STATUSES),
            )
        )
        filters.append(Customer.id.in_(trip_sub))

    stmt = (
        select(
            Customer,
            func.coalesce(agg.c.trips_completed, 0).label("trips_completed"),
            agg.c.last_trip_date.label("last_trip_date"),
        )
        .outerjoin(agg, agg.c.customer_id == Customer.id)
        .where(*filters)
    )
    return stmt, agg


async def count_campaign_recipients(db: AsyncSession, segment: CampaignSegmentSchema) -> int:
    stmt, _ = build_campaign_recipients_query(segment)
    count_stmt = select(func.count()).select_from(stmt.subquery())
    return int(await db.scalar(count_stmt) or 0)


async def preview_campaign_count(
    db: AsyncSession, segment: CampaignSegmentSchema
) -> CampaignPreviewResponse:
    return CampaignPreviewResponse(count=await count_campaign_recipients(db, segment))


async def _campaign_opened_count(db: AsyncSession, campaign_id: uuid.UUID) -> int:
    return int(
        await db.scalar(
            select(func.count(func.distinct(MessageLog.customer_id))).where(
                MessageLog.campaign_id == campaign_id,
                MessageLog.customer_id.is_not(None),
                MessageLog.status == MessageStatus.OPENED.value,
            )
        )
        or 0
    )


async def _to_campaign_response(db: AsyncSession, row: Campaign) -> CampaignResponse:
    segment = CampaignSegmentSchema.model_validate(row.segment or {})
    return CampaignResponse(
        id=row.id,
        name=row.name,
        segment=segment,
        template_id=row.template_id,
        status=row.status,
        recipient_count=await count_campaign_recipients(db, segment),
        opened_count=await _campaign_opened_count(db, row.id),
        created_by=row.created_by,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


async def list_campaigns(db: AsyncSession) -> list[CampaignResponse]:
    rows = (
        await db.execute(select(Campaign).order_by(Campaign.created_at.desc(), Campaign.id.desc()))
    ).scalars().all()
    return [await _to_campaign_response(db, r) for r in rows]


async def _require_campaign_template(db: AsyncSession, template_id: uuid.UUID) -> None:
    """Only campaign templates carry the opt-out link, so nothing else may be sent in bulk."""
    template = await db.get(MessageTemplate, template_id)
    if template is None:
        raise NotFoundError("Message template was not found.")
    if template.kind != MessageTemplateKind.CAMPAIGN.value or not template.is_active:
        raise AppError(
            "Choose an active campaign template.", status_code=422, code="invalid_template"
        )


async def create_campaign(
    db: AsyncSession, payload: CampaignCreateRequest, *, admin: AdminUser
) -> CampaignResponse:
    await _require_campaign_template(db, payload.template_id)
    row = Campaign(
        name=payload.name,
        segment=payload.segment.model_dump(mode="json"),
        template_id=payload.template_id,
        status=payload.status,
        created_by=admin.id,
    )
    db.add(row)
    await db.flush()
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="campaign.created",
            resource_type="campaign",
            resource_id=str(row.id),
            details={"name": row.name, "status": row.status},
        )
    )
    await db.commit()
    await db.refresh(row)
    return await _to_campaign_response(db, row)


async def update_campaign(
    db: AsyncSession,
    campaign_id: uuid.UUID,
    payload: CampaignUpdateRequest,
    *,
    admin: AdminUser,
) -> CampaignResponse:
    row = await db.get(Campaign, campaign_id)
    if row is None:
        raise NotFoundError("Campaign was not found.")
    changes = payload.model_dump(exclude_unset=True)
    if "template_id" in changes:
        await _require_campaign_template(db, changes["template_id"])
    if "segment" in changes and changes["segment"] is not None:
        row.segment = payload.segment.model_dump(mode="json")  # type: ignore[union-attr]
        changes.pop("segment")
    for field, value in changes.items():
        setattr(row, field, value)
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="campaign.updated",
            resource_type="campaign",
            resource_id=str(row.id),
            details={"fields": sorted(payload.model_fields_set)},
        )
    )
    await db.commit()
    await db.refresh(row)
    return await _to_campaign_response(db, row)


async def get_campaign_recipients(
    db: AsyncSession,
    campaign_id: uuid.UUID,
    *,
    page: int = 1,
    page_size: int = 25,
) -> CampaignRecipientsResponse:
    campaign = await db.get(Campaign, campaign_id)
    if campaign is None:
        raise NotFoundError("Campaign was not found.")
    segment = CampaignSegmentSchema.model_validate(campaign.segment or {})
    stmt, _ = build_campaign_recipients_query(segment)

    total = int(await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    opened_total = await _campaign_opened_count(db, campaign.id)
    if total == 0:
        return CampaignRecipientsResponse(
            items=[], total=0, opened_total=opened_total, page=page, page_size=page_size
        )

    rows = (
        await db.execute(
            stmt.order_by(Customer.full_name.asc(), Customer.id.asc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).all()
    customer_ids = [c.id for c, _, _ in rows]

    opened_rows = (
        await db.execute(
            select(
                MessageLog.customer_id,
                func.max(MessageLog.created_at).label("opened_at"),
            )
            .where(
                MessageLog.campaign_id == campaign.id,
                MessageLog.customer_id.in_(customer_ids),
                MessageLog.status == MessageStatus.OPENED.value,
            )
            .group_by(MessageLog.customer_id)
        )
    ).all()
    opened_map = {cid: ts for cid, ts in opened_rows if cid is not None}

    items = [
        CampaignRecipientItem(
            customer_id=customer.id,
            full_name=customer.full_name,
            phone=customer.phone,
            tags=customer.normalized_tags(),
            trips_completed=int(trips_completed or 0),
            last_trip_date=last_trip_date,
            opened=customer.id in opened_map,
            opened_at=opened_map.get(customer.id),
            opt_out_url=_build_opt_out_url(customer.id),
        )
        for customer, trips_completed, last_trip_date in rows
    ]
    return CampaignRecipientsResponse(
        items=items,
        total=total,
        opened_total=opened_total,
        page=page,
        page_size=page_size,
    )


# ---------------------------------------------------------------------------
# Public opt-out
# ---------------------------------------------------------------------------


async def opt_out_marketing_by_token(
    db: AsyncSession, token: str
) -> MarketingOptOutResponse:
    """Set marketing_consent=false using a purpose-bound HMAC token (same response on repeat)."""
    customer_id = verify_marketing_opt_out_token(token)
    from app.services.customers import resolve_active_customer

    customer = (
        await db.execute(
            select(Customer)
            .where(Customer.id == customer_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if customer is not None and customer.merged_into_id is not None:
        # The link was sent before a merge: the surviving profile holds the consent now.
        survivor = await resolve_active_customer(db, customer)
        customer = await db.get(
            Customer, survivor.id, with_for_update=True, populate_existing=True
        )
    if customer is not None and customer.marketing_consent:
        customer.marketing_consent = False
        customer.marketing_consent_at = datetime.now(UTC)
        customer.marketing_consent_source = "OPT_OUT"
        await db.commit()
    return MarketingOptOutResponse(opted_out=True, message=_OPT_OUT_SUCCESS_MESSAGE)
