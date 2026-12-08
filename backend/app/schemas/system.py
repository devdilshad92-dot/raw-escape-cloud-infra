from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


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

