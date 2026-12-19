from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.public import CamelModel


class HealthResponse(BaseModel):
    """Liveness and database connectivity check payload for `/health`."""

    status: Literal["ok", "degraded"]
    database: Literal["connected", "unavailable"]
    checked_at: datetime


class PublicServiceStatusResponse(BaseModel):
    """Public-safe service availability payload matching frontend `PublicServiceStatus`."""

    model_config = ConfigDict(populate_by_name=True)

    state: Literal["checking", "operational", "degraded", "unavailable"]
    summary: str
    last_checked_at: datetime = Field(serialization_alias="lastCheckedAt")


class AdminTelemetryResponse(CamelModel):
    """
    Restricted DevOps telemetry payload for authorized administrators only (AGENTS.md Section 7).
    Never exposes credentials, internal IPs, connection strings, or sensitive logs.
    """

    app_env: str
    version: str
    uptime_seconds: int
    database_status: Literal["connected", "unavailable"]
    db_latency_ms: float | None = None
    s3_public_configured: bool
    s3_private_configured: bool
    pdf_renderer_status: Literal["ok", "fonts_missing", "libraries_missing", "render_failed"]
    active_reservations_count: int
    confirmed_bookings_count: int
    collected_revenue_inr: int = 0
    pending_balance_due_inr: int = 0
    checked_at: datetime
