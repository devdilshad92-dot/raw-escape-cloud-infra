import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, Header, Query, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.api.deps.auth import require_roles
from app.api.deps.rate_limit import client_ip
from app.core.database import get_db, get_session_factory
from app.models import AdminRoleSlug, AdminUser, EnquiryLead
from app.schemas.leads import (
    AdminLeadResponse,
    AdminLeadSearchRequest,
    AdminLeadUpdateRequest,
    LeadChannel,
    LeadReceivedResponse,
    PublicLeadCreateRequest,
    SocialLeadWebhookRequest,
)
from app.services.booking_exports import build_leads_xlsx
from app.services.leads import (
    create_public_lead,
    create_social_lead,
    list_admin_leads,
    push_lead_to_sheet,
    record_desk_enquiry,
    resolve_assignee_names,
    to_admin_response,
    update_admin_lead,
)

public_leads_router = APIRouter(prefix="/public/leads", tags=["leads"])
social_leads_webhook_router = APIRouter(prefix="/webhooks", tags=["webhooks"])
admin_leads_router = APIRouter(prefix="/admin/leads", tags=["admin-leads"])

# Leads hold names and phone numbers: operations (sales follow-up) and super admin only.
_LEADS_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER)

SessionFactory = Annotated[async_sessionmaker[AsyncSession], Depends(get_session_factory)]
ScoreFilter = Literal["HOT", "WARM", "LOW"]
StatusFilter = Literal["NEW", "CONTACTED", "QUALIFIED", "QUOTED", "CONVERTED", "CLOSED"]
FollowUpFilter = Literal["overdue", "today", "week"]


@public_leads_router.post(
    "", response_model=LeadReceivedResponse, status_code=status.HTTP_202_ACCEPTED
)
async def submit_lead(
    payload: PublicLeadCreateRequest,
    request: Request,
    background: BackgroundTasks,
    db: Annotated[AsyncSession, Depends(get_db)],
    session_factory: SessionFactory,
) -> LeadReceivedResponse:
    """Website popup, /enquire funnel and season-notify sign-ups (rate-limited, 24h dedupe)."""
    lead_id, sheets_url = await create_public_lead(db, payload, client_ip=client_ip(request))
    if sheets_url:
        background.add_task(push_lead_to_sheet, session_factory, lead_id, sheets_url)
    return LeadReceivedResponse()


@social_leads_webhook_router.post(
    "/social-leads", response_model=LeadReceivedResponse, status_code=status.HTTP_202_ACCEPTED
)
async def social_lead_webhook(
    payload: SocialLeadWebhookRequest,
    background: BackgroundTasks,
    db: Annotated[AsyncSession, Depends(get_db)],
    session_factory: SessionFactory,
    x_webhook_secret: Annotated[str | None, Header(max_length=256)] = None,
) -> LeadReceivedResponse:
    """Leads from ManyChat / Meta Instagram & WhatsApp DM bots (X-Webhook-Secret header)."""
    lead_id, sheets_url = await create_social_lead(db, payload, provided_secret=x_webhook_secret)
    if sheets_url:
        background.add_task(push_lead_to_sheet, session_factory, lead_id, sheets_url)
    return LeadReceivedResponse()


@admin_leads_router.post("/dm", response_model=AdminLeadResponse)
async def log_direct_message(
    payload: SocialLeadWebhookRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_LEADS_GUARD)],
) -> AdminLeadResponse:
    """Save a direct enquiry without sending messages or forwarding to Sheets."""
    lead, _ = await record_desk_enquiry(db, payload)
    return to_admin_response(lead)


@admin_leads_router.get("", response_model=list[AdminLeadResponse])
async def admin_list_leads(
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_LEADS_GUARD)],
    score: ScoreFilter | None = None,
    status_filter: Annotated[StatusFilter | None, Query(alias="status")] = None,
    search: Annotated[str | None, Query(max_length=120)] = None,
    assignee: Annotated[str | None, Query(max_length=64)] = None,
    follow_up: Annotated[FollowUpFilter | None, Query(alias="followUp")] = None,
    source_channel: Annotated[LeadChannel | None, Query(alias="sourceChannel")] = None,
) -> list[AdminLeadResponse]:
    leads = await list_admin_leads(
        db,
        score=score,
        status=status_filter,
        search=search,
        assignee=assignee,
        follow_up=follow_up,
        source_channel=source_channel,
        current_admin_id=admin.id,
    )
    names = await resolve_assignee_names(db, leads)
    return [
        to_admin_response(
            lead,
            assignee_name=names.get(lead.assignee_admin_id) if lead.assignee_admin_id else None,
        )
        for lead in leads
    ]


def _leads_workbook(leads: list[EnquiryLead]) -> Response:
    return Response(
        content=build_leads_xlsx(leads),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="raw-escape-leads.xlsx"'},
    )


@admin_leads_router.get("/export.xlsx")
async def admin_export_leads(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_LEADS_GUARD)],
    score: ScoreFilter | None = None,
    status_filter: Annotated[StatusFilter | None, Query(alias="status")] = None,
    search: Annotated[str | None, Query(max_length=120)] = None,
) -> Response:
    leads = await list_admin_leads(db, score=score, status=status_filter, search=search, limit=5000)
    return _leads_workbook(leads)


@admin_leads_router.post("/search", response_model=list[AdminLeadResponse])
async def admin_search_leads(
    payload: AdminLeadSearchRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_LEADS_GUARD)],
) -> list[AdminLeadResponse]:
    """Same list as GET /admin/leads with the filters in the body."""
    return await admin_list_leads(
        db,
        admin,
        payload.score,
        payload.status,
        payload.search,
        payload.assignee,
        payload.follow_up,
        payload.source_channel,
    )


@admin_leads_router.post("/export.xlsx")
async def admin_export_leads_search(
    payload: AdminLeadSearchRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_LEADS_GUARD)],
) -> Response:
    """Workbook with exactly the leads the same filters show on screen."""
    leads = await list_admin_leads(
        db,
        score=payload.score,
        status=payload.status,
        search=payload.search,
        assignee=payload.assignee,
        follow_up=payload.follow_up,
        source_channel=payload.source_channel,
        current_admin_id=admin.id,
        limit=5000,
    )
    return _leads_workbook(leads)


@admin_leads_router.patch("/{lead_id}", response_model=AdminLeadResponse)
async def admin_update_lead(
    lead_id: uuid.UUID,
    payload: AdminLeadUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_LEADS_GUARD)],
) -> AdminLeadResponse:
    return await update_admin_lead(db, lead_id, payload, admin=admin)
