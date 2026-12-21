import uuid
from datetime import datetime
from enum import StrEnum
from typing import TYPE_CHECKING

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.audit import AuditLog


class AdminRoleSlug(StrEnum):
    """Canonical backend-enforced administrator role identifiers (AGENTS.md Section 8)."""

    SUPER_ADMIN = "super_admin"
    OPERATIONS_MANAGER = "operations_manager"
    FINANCE_MANAGER = "finance_manager"
    CONTENT_MANAGER = "content_manager"
    TREK_LEADER = "trek_leader"


class StaffPayType(StrEnum):
    """How a staff member is paid; decides which parts of the monthly payout apply."""

    MONTHLY_SALARY = "monthly_salary"
    PER_TRIP_FEE = "per_trip_fee"
    COMMISSION_ONLY = "commission_only"
    HYBRID = "hybrid"


class StaffCapability(StrEnum):
    """Per-user permission overrides a super admin can grant or revoke on top of the role."""

    VIEW_ID_PHOTOS = "can_view_id_photos"
    MANAGE_EXPENSES = "can_manage_expenses"
    ISSUE_REFUNDS = "can_issue_refunds"
    MANAGE_BATCHES = "can_manage_batches"
    EDIT_CMS = "can_edit_cms"


class AdminRole(TimestampMixin, Base):
    """Role definition governing backend RBAC permissions for admin users."""

    __tablename__ = "admin_roles"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    slug: Mapped[str] = mapped_column(String(60), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    permissions: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)

    users: Mapped[list["AdminUser"]] = relationship(back_populates="role")


class AdminSession(Base):
    """One staff sign-in. Revoking it ends the refresh token and its access tokens."""

    __tablename__ = "admin_sessions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    admin_user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_used_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(255), nullable=True)


class AdminTwoFactor(Base):
    """Per-admin TOTP enrolment storing only a random nonce; the secret is derived on demand."""

    __tablename__ = "admin_two_factor"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    admin_user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="CASCADE"),
        unique=True,
        index=True,
        nullable=False,
    )
    nonce: Mapped[bytes] = mapped_column(LargeBinary(32), nullable=False)
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_used_step: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )


class AdminRecoveryCode(Base):
    """Single-use HMAC-hashed recovery code for an admin with two-factor enabled."""

    __tablename__ = "admin_recovery_codes"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    admin_user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    code_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )


class AdminUser(TimestampMixin, Base):
    """Authenticated administrator account with role-based permissions."""

    __tablename__ = "admin_users"
    __table_args__ = (
        CheckConstraint(
            "pay_type IN ('monthly_salary', 'per_trip_fee', 'commission_only', 'hybrid')",
            name="valid_staff_pay_type",
        ),
        CheckConstraint(
            "monthly_salary_paise >= 0 AND per_trip_fee_paise >= 0 "
            "AND referral_commission_per_seat_paise >= 0",
            name="non_negative_staff_pay",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    full_name: Mapped[str] = mapped_column(String(150), nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    role_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_roles.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    # Hidden "owner" account: kept out of the Team listing and every team-management API,
    # and shown under a neutral label in the audit log. Created only via the server CLI.
    is_hidden: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    # Grants the restricted DevOps telemetry view. Checked directly, never via role, so that
    # not even an ordinary Super Admin can see it unless this flag is set on the account.
    can_view_devops: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )

    # Contact and field safety.
    phone: Mapped[str | None] = mapped_column(String(20), nullable=True)
    blood_group: Mapped[str | None] = mapped_column(String(8), nullable=True)
    emergency_contact_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    emergency_contact_phone: Mapped[str | None] = mapped_column(String(20), nullable=True)
    certification_note: Mapped[str | None] = mapped_column(String(300), nullable=True)

    # Compensation, in integer paise like the finance ledger.
    pay_type: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=StaffPayType.MONTHLY_SALARY.value,
        server_default=StaffPayType.MONTHLY_SALARY.value,
    )
    monthly_salary_paise: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=0, server_default="0"
    )
    per_trip_fee_paise: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=0, server_default="0"
    )
    referral_commission_per_seat_paise: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=0, server_default="0"
    )
    upi_id: Mapped[str | None] = mapped_column(String(100), nullable=True)

    # {capability: bool}; a missing key means "use the role default".
    permission_overrides: Mapped[dict[str, bool]] = mapped_column(
        JSON, nullable=False, default=dict, server_default="{}"
    )

    role: Mapped["AdminRole"] = relationship(back_populates="users")
    audit_logs: Mapped[list["AuditLog"]] = relationship(back_populates="actor_admin")


class StaffPayout(TimestampMixin, Base):
    """One recorded monthly payout per staff member; the unique key makes payroll idempotent."""

    __tablename__ = "staff_payouts"
    __table_args__ = (
        UniqueConstraint("admin_user_id", "payout_month", name="uq_staff_payouts_user_month"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    admin_user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    # "YYYY-MM" in IST.
    payout_month: Mapped[str] = mapped_column(String(7), nullable=False)
    # Deleting the Salary overhead line removes this record so the month can be paid again.
    finance_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("finance_entries.id", ondelete="CASCADE"),
        unique=True,
        nullable=True,
    )
    base_salary_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    trip_fees_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    trip_count: Mapped[int] = mapped_column(nullable=False)
    referral_commission_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    referred_seats: Mapped[int] = mapped_column(nullable=False)
    total_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    recorded_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )
