from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import check_db_health, get_db
from app.schemas.system import HealthResponse, PublicServiceStatusResponse

health_router = APIRouter(tags=["system"])
status_router = APIRouter(prefix="/system", tags=["system"])


@health_router.get("/health", response_model=HealthResponse)
async def health_check(
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> HealthResponse:
    """Verify application liveness and live database connectivity."""
    db_ok = await check_db_health(db)
    checked_at = datetime.now(UTC)

    if not db_ok:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return HealthResponse(
            status="degraded",
            database="unavailable",
            checked_at=checked_at,
        )

    return HealthResponse(
        status="ok",
        database="connected",
        checked_at=checked_at,
    )


@status_router.get("/status", response_model=PublicServiceStatusResponse)
async def public_service_status(
    db: Annotated[AsyncSession, Depends(get_db)],
) -> PublicServiceStatusResponse:
    """
    Return public-safe service availability without exposing private cluster,
    latency, credential, or database connection details (AGENTS.md Section 7).
    """
    db_ok = await check_db_health(db)
    checked_at = datetime.now(UTC)

    if not db_ok:
        return PublicServiceStatusResponse(
            state="degraded",
            summary="Service is reachable, but database connectivity check failed.",
            last_checked_at=checked_at,
        )

    return PublicServiceStatusResponse(
        state="operational",
        summary="Booking API and database are reachable.",
        last_checked_at=checked_at,
    )

