from datetime import UTC, datetime
from time import monotonic
from typing import Annotated

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.api.deps.auth import require_devops
from app.core.config import get_settings
from app.core.database import check_db_health, get_db
from app.models import (
    TRAVELLING_STATUSES,
    AdminUser,
    Booking,
    BookingStatus,
    Payment,
)
from app.schemas.system import (
    AdminTelemetryResponse,
    HealthResponse,
    PublicServiceStatusResponse,
)
from app.services.brochure.renderer import pdf_renderer_status

_PROCESS_START_MONOTONIC = monotonic()

health_router = APIRouter(tags=["system"])
status_router = APIRouter(prefix="/system", tags=["system"])

# DevOps telemetry is limited to accounts with the can_view_devops flag (the hidden
# owner account), not granted by role: ordinary Super Admins and Operations Managers
# no longer see infrastructure telemetry.
_TELEMETRY_GUARD = require_devops()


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


@status_router.get("/telemetry", response_model=AdminTelemetryResponse)
async def admin_system_telemetry(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_TELEMETRY_GUARD)],
) -> AdminTelemetryResponse:
    """Return detailed operational & latency telemetry restricted to authorized admins."""
    settings = get_settings()
    probe_start = monotonic()
    db_ok = await check_db_health(db)
    db_latency_ms = round((monotonic() - probe_start) * 1000, 2) if db_ok else None

    active_reservations = 0
    confirmed_bookings = 0
    collected_revenue_inr = 0
    pending_balance_due_inr = 0
    if db_ok:
        active_reservations = (
            await db.scalar(
                select(func.count())
                .select_from(Booking)
                .where(
                    Booking.status.in_(
                        [BookingStatus.RESERVED.value, BookingStatus.PAYMENT_PENDING.value]
                    )
                )
            )
            or 0
        )
        confirmed_bookings = (
            await db.scalar(
                select(func.count())
                .select_from(Booking)
                .where(Booking.status.in_(TRAVELLING_STATUSES))
            )
            or 0
        )
        collected_paise = (
            await db.scalar(
                select(func.coalesce(func.sum(Payment.amount_paise), 0)).where(
                    Payment.status == "CAPTURED"
                )
            )
            or 0
        )
        collected_revenue_inr = int(collected_paise) // 100
        pending_balance_due_inr = int(
            await db.scalar(
                select(func.coalesce(func.sum(Booking.balance_due_inr), 0)).where(
                    Booking.status.in_(
                        [*TRAVELLING_STATUSES, BookingStatus.COMPLETED.value]
                    )
                )
            )
            or 0
        )

    pdf_status = await run_in_threadpool(pdf_renderer_status)

    return AdminTelemetryResponse(
        app_env=settings.app_env,
        version="0.1.0",
        uptime_seconds=int(monotonic() - _PROCESS_START_MONOTONIC),
        database_status="connected" if db_ok else "unavailable",
        db_latency_ms=db_latency_ms,
        s3_public_configured=bool(settings.s3_public_bucket),
        s3_private_configured=bool(settings.s3_private_bucket),
        pdf_renderer_status=pdf_status,
        active_reservations_count=active_reservations,
        confirmed_bookings_count=confirmed_bookings,
        collected_revenue_inr=collected_revenue_inr,
        pending_balance_due_inr=pending_balance_due_inr,
        checked_at=datetime.now(UTC),
    )
