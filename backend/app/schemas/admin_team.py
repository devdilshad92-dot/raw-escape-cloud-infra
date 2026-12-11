"""Team & Roles management contracts (super admin only)."""

from datetime import datetime

from pydantic import Field, field_validator

from app.models import AdminRoleSlug
from app.schemas.public import CamelModel

STAFF_PASSWORD_MIN_LENGTH = 12


def _normalize_email(value: str) -> str:
    normalized = value.strip().lower()
    local, sep, domain = normalized.partition("@")
    if not sep or not local or "." not in domain:
        raise ValueError("Enter a valid email address.")
    return normalized


def _normalize_name(value: str) -> str:
    cleaned = " ".join(value.split())
    if not cleaned:
        raise ValueError("Name cannot be blank.")
    return cleaned


class AdminStaffResponse(CamelModel):
    id: str
    full_name: str
    email: str
    role: AdminRoleSlug
    role_name: str
    is_active: bool
    created_at: datetime
    last_login_at: datetime | None = None


class AdminRoleOption(CamelModel):
    slug: AdminRoleSlug
    name: str
    description: str | None = None


class AdminStaffCreateRequest(CamelModel):
    full_name: str = Field(min_length=1, max_length=150)
    email: str = Field(min_length=3, max_length=255)
    role: AdminRoleSlug
    password: str = Field(min_length=STAFF_PASSWORD_MIN_LENGTH, max_length=128)

    @field_validator("email")
    @classmethod
    def _clean_email(cls, value: str) -> str:
        return _normalize_email(value)

    @field_validator("full_name")
    @classmethod
    def _clean_name(cls, value: str) -> str:
        return _normalize_name(value)


class AdminStaffUpdateRequest(CamelModel):
    """Partial update: any of name, role, active status or a password reset."""

    full_name: str | None = Field(default=None, min_length=1, max_length=150)
    role: AdminRoleSlug | None = None
    is_active: bool | None = None
    password: str | None = Field(default=None, min_length=STAFF_PASSWORD_MIN_LENGTH, max_length=128)

    @field_validator("full_name")
    @classmethod
    def _clean_name(cls, value: str | None) -> str | None:
        return None if value is None else _normalize_name(value)
