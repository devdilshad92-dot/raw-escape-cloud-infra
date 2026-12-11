from datetime import datetime
from typing import Literal

from pydantic import Field, field_validator

from app.schemas.public import CamelModel


class AdminLoginRequest(CamelModel):
    """Credentials payload for administrator authentication."""

    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=8, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_and_validate_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        local, sep, domain = normalized.partition("@")
        if not sep or not local or "." not in domain:
            raise ValueError("Enter a valid email address.")
        return normalized


class AdminRefreshRequest(CamelModel):
    """Optional JSON fallback for refresh token rotation when cookies are unavailable."""

    refresh_token: str | None = Field(default=None, min_length=10)


class AdminProfileSchema(CamelModel):
    """Authenticated administrator profile returned by login, refresh, and `/me`."""

    id: str
    email: str
    full_name: str
    role: str
    permissions: list[str]
    is_active: bool = True
    # Per-user capability overrides on top of the role (`can_view_id_photos`: true/false).
    permission_overrides: dict[str, bool] = Field(default_factory=dict)
    last_login_at: datetime | None = None


class AdminTokenResponse(CamelModel):
    """Short-lived access token payload; refresh token is delivered via HttpOnly cookie."""

    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int
    admin: AdminProfileSchema

