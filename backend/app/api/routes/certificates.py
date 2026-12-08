"""Public trek completion certificates: PDF download for the booking holder, public verify."""

from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, Request
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.schemas.certificate import CertificateVerificationResponse
from app.services.brochure.service import check_brochure_rate_limit
from app.services.certificates import booking_certificate_pdf, verify_certificate

public_certificates_router = APIRouter(prefix="/public", tags=["certificates"])


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


@public_certificates_router.get(
    "/bookings/{public_reference}/certificate.pdf",
    response_class=Response,
    responses={200: {"content": {"application/pdf": {}}, "description": "Certificate PDF."}},
)
async def download_booking_certificate(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    public_reference: Annotated[str, Path(max_length=40)],
    email: Annotated[str | None, Query(max_length=255)] = None,
    token: Annotated[str | None, Query(max_length=1024)] = None,
) -> Response:
    """Every traveller's completion certificate for a COMPLETED booking (holder only)."""
    # Shares the brochure limiter: both are WeasyPrint renders.
    check_brochure_rate_limit(f"ip:{_client_ip(request)}")
    pdf, filename = await booking_certificate_pdf(
        db, public_reference, email=email, lookup_token=token
    )
    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@public_certificates_router.get(
    "/certificates/{code}", response_model=CertificateVerificationResponse
)
async def get_certificate_verification(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    code: Annotated[str, Path(max_length=32)],
) -> CertificateVerificationResponse:
    """Confirm a certificate code is genuine (rate-limited per client IP)."""
    return await verify_certificate(db, code, client_ip=_client_ip(request))
