"""Team & Roles management contracts (super admin only).

Money follows the finance ledger convention: requests take decimal `*_inr`, responses return
integer `*_paise`.
"""

import re
from datetime import datetime
from decimal import Decimal

from pydantic import Field, field_validator

from app.core.phone import to_e164
from app.models import AdminRoleSlug, StaffCapability, StaffPayType
from app.schemas.public import CamelModel

STAFF_PASSWORD_MIN_LENGTH = 12
BLOOD_GROUPS = ("A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-")
_UPI_RE = re.compile(r"^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.]{1,63}$")
_MAX_PAY_INR = Decimal("10000000")  # ₹1 crore guard against typos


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


def _optional_text(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = " ".join(value.split())
    return cleaned or None


def _optional_phone(value: str | None) -> str | None:
    if value is None or not value.strip():
        return None
    e164 = to_e164(value)
    if e164 is None:
        raise ValueError("Enter a valid phone number (Indian mobile, or + and country code).")
    return e164


class StaffProfileFields(CamelModel):
    """Optional contact, safety and compensation fields shared by create and update."""

    phone: str | None = Field(default=None, max_length=24)
    blood_group: str | None = Field(default=None, max_length=8)
    emergency_contact_name: str | None = Field(default=None, max_length=150)
    emergency_contact_phone: str | None = Field(default=None, max_length=24)
    certification_note: str | None = Field(default=None, max_length=300)
    pay_type: StaffPayType | None = None
    monthly_salary_inr: Decimal | None = Field(default=None, ge=0, le=_MAX_PAY_INR)
    per_trip_fee_inr: Decimal | None = Field(default=None, ge=0, le=_MAX_PAY_INR)
    referral_commission_per_seat_inr: Decimal | None = Field(default=None, ge=0, le=_MAX_PAY_INR)
    upi_id: str | None = Field(default=None, max_length=100)

    @field_validator("phone", "emergency_contact_phone")
    @classmethod
    def _clean_phone(cls, value: str | None) -> str | None:
        return _optional_phone(value)

    @field_validator("blood_group")
    @classmethod
    def _clean_blood_group(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        normalized = value.strip().upper().replace(" ", "")
        if normalized not in BLOOD_GROUPS:
            raise ValueError(f"Blood group must be one of {', '.join(BLOOD_GROUPS)}.")
        return normalized

    @field_validator("emergency_contact_name", "certification_note")
    @classmethod
    def _clean_text(cls, value: str | None) -> str | None:
        return _optional_text(value)

    @field_validator("upi_id")
    @classmethod
    def _clean_upi(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        cleaned = value.strip()
        if not _UPI_RE.match(cleaned):
            raise ValueError("Enter a valid UPI ID, for example name@okhdfcbank.")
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
    phone: str | None = None
    blood_group: str | None = None
    emergency_contact_name: str | None = None
    emergency_contact_phone: str | None = None
    certification_note: str | None = None
    pay_type: StaffPayType
    monthly_salary_paise: int
    per_trip_fee_paise: int
    referral_commission_per_seat_paise: int
    upi_id: str | None = None
    permission_overrides: dict[str, bool] = Field(default_factory=dict)
    two_factor_enabled: bool = False


class AdminRoleOption(CamelModel):
    slug: AdminRoleSlug
    name: str
    description: str | None = None


class AdminStaffCreateRequest(StaffProfileFields):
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


class AdminStaffUpdateRequest(StaffProfileFields):
    """Partial update: profile, pay, role, active status, permission overrides, password reset."""

    full_name: str | None = Field(default=None, min_length=1, max_length=150)
    role: AdminRoleSlug | None = None
    is_active: bool | None = None
    password: str | None = Field(default=None, min_length=STAFF_PASSWORD_MIN_LENGTH, max_length=128)
    # Replaces the whole override map; omit a capability to fall back to the role default.
    permission_overrides: dict[StaffCapability, bool] | None = None

    @field_validator("full_name")
    @classmethod
    def _clean_name(cls, value: str | None) -> str | None:
        return None if value is None else _normalize_name(value)


class StaffPayoutRecord(CamelModel):
    id: str
    total_paise: int
    finance_entry_id: str | None = None
    recorded_at: datetime


class StaffPayrollLine(CamelModel):
    staff_id: str
    full_name: str
    role: AdminRoleSlug
    is_active: bool
    pay_type: StaffPayType
    upi_id: str | None = None
    base_salary_paise: int
    trip_count: int
    trip_fees_paise: int
    referred_bookings_count: int
    referred_seats_count: int
    earned_commission_paise: int
    total_paise: int
    payout: StaffPayoutRecord | None = None


class StaffPayrollResponse(CamelModel):
    month: str
    lines: list[StaffPayrollLine]
    total_due_paise: int
    total_paid_paise: int


class StaffPayoutRequest(CamelModel):
    month: str = Field(min_length=7, max_length=7)
