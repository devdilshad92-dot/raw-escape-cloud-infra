"""Public quotation link. The token travels only in request bodies, never in a URL."""

from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.schemas.quotations import (
    QuotationLinkAcceptRequest,
    QuotationLinkChangeRequest,
    QuotationLinkRequest,
    QuotationLinkResponse,
)
from app.services.quotation_links import accept_link, link_pdf, open_link, request_changes

public_quotations_router = APIRouter(prefix="/quotations", tags=["quotation-links"])

Db = Annotated[AsyncSession, Depends(get_db)]


def _ip(request: Request) -> str | None:
    return request.client.host if request.client else None


@public_quotations_router.post("/open", response_model=QuotationLinkResponse)
async def public_open_quotation(
    request: Request, response: Response, payload: QuotationLinkRequest, db: Db
) -> QuotationLinkResponse:
    response.headers["Cache-Control"] = "no-store"
    return await open_link(db, payload.token, client_ip=_ip(request))


@public_quotations_router.post("/pdf")
async def public_quotation_pdf(
    request: Request, payload: QuotationLinkRequest, db: Db
) -> Response:
    pdf, filename = await link_pdf(db, payload.token, client_ip=_ip(request))
    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "private, no-store",
        },
    )


@public_quotations_router.post("/accept", response_model=QuotationLinkResponse)
async def public_accept_quotation(
    request: Request, payload: QuotationLinkAcceptRequest, db: Db
) -> QuotationLinkResponse:
    return await accept_link(db, payload, client_ip=_ip(request))


@public_quotations_router.post("/request-changes", response_model=QuotationLinkResponse)
async def public_request_quotation_changes(
    request: Request, payload: QuotationLinkChangeRequest, db: Db
) -> QuotationLinkResponse:
    return await request_changes(db, payload, client_ip=_ip(request))
