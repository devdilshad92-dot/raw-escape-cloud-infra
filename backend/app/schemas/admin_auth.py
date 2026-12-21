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
    # True only for the hidden owner account; drives the restricted DevOps telemetry view.
    can_view_devops: bool = False
    last_login_at: datetime | None = None


class AdminTokenResponse(CamelModel):
    """Short-lived access token payload; refresh token is delivered via HttpOnly cookie."""

    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int
    admin: AdminProfileSchema


class AdminSessionSchema(CamelModel):
    """Public-safe summary of one live staff sign-in session."""

    id: str
    created_at: datetime
    last_used_at: datetime
    device_label: str
    current: bool


class AdminSessionListResponse(CamelModel):
    """List of the signed-in staff member's active sessions."""

    sessions: list[AdminSessionSchema]


class AdminRevokeOthersResponse(CamelModel):
    """Outcome of ending all other active sessions for the signed-in staff member."""

    revoked_count: int


class AdminTwoFactorChallengeResponse(CamelModel):
    """Returned by POST /admin/auth/login when the account has confirmed two-factor sign-in."""

    two_factor_required: Literal[True] = True
    challenge_token: str


class AdminTwoFactorLoginRequest(CamelModel):
    """Second login step verifying a TOTP or single-use recovery code against a challenge JWT."""

    challenge_token: str = Field(min_length=10, max_length=2048)
    code: str = Field(min_length=1, max_length=32)


class AdminTwoFactorStatusResponse(CamelModel):
    """Caller's current two-factor enrolment status."""

    enabled: bool
    pending_setup: bool = False
    confirmed_at: datetime | None = None
    recovery_codes_remaining: int = 0


class AdminTwoFactorSetupRequest(CamelModel):
    """Current password required to start or restart two-factor setup."""

    password: str = Field(min_length=1, max_length=128)


class AdminTwoFactorSetupResponse(CamelModel):
    """One-time setup payload shown only in memory while enrolling an authenticator app."""

    otpauth_uri: str
    secret: str


class AdminTwoFactorConfirmRequest(CamelModel):
    """6-digit authenticator code confirming an unfinished setup."""

    code: str = Field(min_length=6, max_length=16)


class AdminTwoFactorRecoveryCodesResponse(CamelModel):
    """Fresh batch of 10 single-use recovery codes (shown once)."""

    recovery_codes: list[str]


class AdminTwoFactorDisableRequest(CamelModel):
    """Current password and either a TOTP code or a recovery code to turn off two-factor."""

    password: str = Field(min_length=1, max_length=128)
    code: str = Field(min_length=1, max_length=32)


class AdminTwoFactorRegenerateRequest(CamelModel):
    """Current password and a valid TOTP code to replace all recovery codes."""

    password: str = Field(min_length=1, max_length=128)
    code: str = Field(min_length=6, max_length=16)



class AdminPasswordChangeRequest(CamelModel):
    """Current password plus a new one for a signed-in administrator's own account."""

    current_password: str = Field(min_length=1, max_length=128)
    # Same minimum as staff passwords set from Team & Roles.
    new_password: str = Field(min_length=12, max_length=128)
