from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.schemas.invitations import (
    InvitationCompleteBody,
    InvitationPublicResponse,
    InvitationResolveRequest,
)
from app.services.invitations import complete_invitation, resolve_invitation

public_invitations_router = APIRouter(prefix="/public/invitations", tags=["invitations"])


@public_invitations_router.post("/resolve", response_model=InvitationPublicResponse)
async def resolve_participant_invitation(
    payload: InvitationResolveRequest,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> InvitationPublicResponse:
    """Resolve a participant's private link token from the JSON body (never in URL)."""
    response.headers["Cache-Control"] = "no-store"
    client_ip = request.client.host if request.client else None
    return await resolve_invitation(db, payload.token, client_ip=client_ip)


@public_invitations_router.post("/complete", response_model=InvitationPublicResponse)
async def complete_participant_invitation(
    payload: InvitationCompleteBody,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> InvitationPublicResponse:
    """Submit or update the invited participant's own details."""
    response.headers["Cache-Control"] = "no-store"
    client_ip = request.client.host if request.client else None
    return await complete_invitation(db, payload.token, payload, client_ip=client_ip)
