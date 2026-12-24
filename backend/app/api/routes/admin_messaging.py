"""Admin routes for message templates, message log, campaigns, and public opt-out."""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.messaging import (
    CampaignCreateRequest,
    CampaignPreviewRequest,
    CampaignPreviewResponse,
    CampaignRecipientsResponse,
    CampaignResponse,
    CampaignUpdateRequest,
    MarketingOptOutRequest,
    MarketingOptOutResponse,
    MessageLogCreateRequest,
    MessageLogResponse,
    MessageTemplateCreateRequest,
    MessageTemplateResponse,
    MessageTemplateUpdateRequest,
)
from app.services.messaging import (
    create_campaign,
    create_message_template,
    delete_message_template,
    get_campaign_recipients,
    list_campaigns,
    list_message_templates,
    log_manual_message_open,
    opt_out_marketing_by_token,
    preview_campaign_count,
    update_campaign,
    update_message_template,
)

admin_messaging_router = APIRouter(prefix="/admin", tags=["admin-messaging"])
public_marketing_router = APIRouter(prefix="/public/marketing", tags=["public-marketing"])

_OPS_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER)
_DESK_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.TREK_LEADER)


# ---------------------------------------------------------------------------
# Message templates (ops CRUD, desk read for message picker)
# ---------------------------------------------------------------------------


@admin_messaging_router.get("/message-templates", response_model=list[MessageTemplateResponse])
async def admin_list_message_templates(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
    kind: Annotated[str | None, Query(max_length=20)] = None,
    active_only: Annotated[bool, Query(alias="activeOnly")] = False,
    language: Annotated[Literal["en", "ml"] | None, Query()] = None,
) -> list[MessageTemplateResponse]:
    return await list_message_templates(db, kind=kind, active_only=active_only, language=language)


@admin_messaging_router.post(
    "/message-templates",
    response_model=MessageTemplateResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_message_template(
    payload: MessageTemplateCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> MessageTemplateResponse:
    return await create_message_template(db, payload, admin=admin)


@admin_messaging_router.patch(
    "/message-templates/{template_id}", response_model=MessageTemplateResponse
)
async def admin_update_message_template(
    template_id: uuid.UUID,
    payload: MessageTemplateUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> MessageTemplateResponse:
    return await update_message_template(db, template_id, payload, admin=admin)


@admin_messaging_router.delete(
    "/message-templates/{template_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def admin_delete_message_template(
    template_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> None:
    await delete_message_template(db, template_id, admin=admin)


# ---------------------------------------------------------------------------
# Manual WhatsApp message log (body is never stored)
# ---------------------------------------------------------------------------


@admin_messaging_router.post(
    "/messages/log",
    response_model=MessageLogResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_log_message_opened(
    payload: MessageLogCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
) -> MessageLogResponse:
    return await log_manual_message_open(db, payload, admin=admin)


# ---------------------------------------------------------------------------
# Campaigns (ops only)
# ---------------------------------------------------------------------------


@admin_messaging_router.post("/campaigns/preview", response_model=CampaignPreviewResponse)
async def admin_preview_campaign(
    payload: CampaignPreviewRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> CampaignPreviewResponse:
    return await preview_campaign_count(db, payload.segment)


@admin_messaging_router.get("/campaigns", response_model=list[CampaignResponse])
async def admin_list_campaigns(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> list[CampaignResponse]:
    return await list_campaigns(db)


@admin_messaging_router.post(
    "/campaigns",
    response_model=CampaignResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_campaign(
    payload: CampaignCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> CampaignResponse:
    return await create_campaign(db, payload, admin=admin)


@admin_messaging_router.patch("/campaigns/{campaign_id}", response_model=CampaignResponse)
async def admin_update_campaign(
    campaign_id: uuid.UUID,
    payload: CampaignUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> CampaignResponse:
    return await update_campaign(db, campaign_id, payload, admin=admin)


@admin_messaging_router.get(
    "/campaigns/{campaign_id}/recipients", response_model=CampaignRecipientsResponse
)
async def admin_campaign_recipients(
    campaign_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(alias="pageSize", ge=1, le=100)] = 25,
) -> CampaignRecipientsResponse:
    return await get_campaign_recipients(db, campaign_id, page=page, page_size=page_size)


# ---------------------------------------------------------------------------
# Public opt-out
# ---------------------------------------------------------------------------


@public_marketing_router.post("/opt-out", response_model=MarketingOptOutResponse)
async def public_marketing_opt_out(
    payload: MarketingOptOutRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> MarketingOptOutResponse:
    return await opt_out_marketing_by_token(db, payload.token)
