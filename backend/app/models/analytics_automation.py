"""Models for saved analytics reports and internal staff automation rules/runs."""

import uuid
from datetime import datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Uuid,
    false,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin


class AutomationTrigger(StrEnum):
    """Supported internal automation triggers."""

    LEAD_STALE = "LEAD_STALE"
    FOLLOWUP_OVERDUE = "FOLLOWUP_OVERDUE"
    DEPARTURE_IN_DAYS = "DEPARTURE_IN_DAYS"
    BALANCE_DUE_IN_DAYS = "BALANCE_DUE_IN_DAYS"
    BOOKING_CONFIRMED = "BOOKING_CONFIRMED"
    WAITLIST_SEATS_FREE = "WAITLIST_SEATS_FREE"
    QUOTATION_EXPIRING = "QUOTATION_EXPIRING"
    DEPARTURE_NOT_READY = "DEPARTURE_NOT_READY"
    CANCELLATION_REFUND_DUE = "CANCELLATION_REFUND_DUE"


class AutomationAction(StrEnum):
    """Complete allowlist of safe internal automation actions.

    Refunds, role changes, price/finance changes, and customer messages are impossible by design.
    """

    CREATE_TASK = "CREATE_TASK"
    NOTIFY_STAFF = "NOTIFY_STAFF"
    ADD_CUSTOMER_TAG = "ADD_CUSTOMER_TAG"


class AutomationRunStatus(StrEnum):
    """Execution status of one automation run row."""

    DONE = "DONE"
    FAILED = "FAILED"
    SKIPPED = "SKIPPED"


def _sql_in(enum_cls: type[StrEnum]) -> str:
    return ", ".join(f"'{member.value}'" for member in enum_cls)


class SavedReport(TimestampMixin, Base):
    """Per-admin saved analytics report configuration (private to owner, max 20)."""

    __tablename__ = "saved_reports"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    admin_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    config: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)


class AutomationRule(TimestampMixin, Base):
    """Declarative internal automation rule managed by super_admin."""

    __tablename__ = "automation_rules"
    __table_args__ = (
        CheckConstraint(
            f"trigger IN ({_sql_in(AutomationTrigger)})",
            name="valid_trigger",
        ),
        CheckConstraint(
            f"action IN ({_sql_in(AutomationAction)})",
            name="valid_action",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    trigger: Mapped[str] = mapped_column(String(40), index=True, nullable=False)
    conditions: Mapped[dict[str, Any]] = mapped_column(
        JSON, nullable=False, default=dict, server_default="{}"
    )
    action: Mapped[str] = mapped_column(String(40), nullable=False)
    action_config: Mapped[dict[str, Any]] = mapped_column(
        JSON, nullable=False, default=dict, server_default="{}"
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    # Timestamp when the rule was most recently activated; BOOKING_CONFIRMED never backfills.
    activated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Set by the worker on every pass, so "last checked" is true even when nothing matched.
    last_checked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    runs: Mapped[list["AutomationRun"]] = relationship(
        back_populates="rule",
        cascade="all, delete-orphan",
    )


class AutomationRun(Base):
    """Idempotent execution ledger for automation rules keyed by dedupe_key."""

    __tablename__ = "automation_runs"
    __table_args__ = (
        CheckConstraint(
            f"status IN ({_sql_in(AutomationRunStatus)})",
            name="valid_status",
        ),
        CheckConstraint("attempts >= 1", name="positive_attempts"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    rule_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("automation_rules.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    subject_type: Mapped[str] = mapped_column(String(40), nullable=False)
    subject_id: Mapped[str] = mapped_column(String(120), nullable=False)
    dedupe_key: Mapped[str] = mapped_column(String(220), unique=True, index=True, nullable=False)
    status: Mapped[str] = mapped_column(String(20), index=True, nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    error_code: Mapped[str | None] = mapped_column(String(100), nullable=True)
    next_retry_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), index=True, nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )

    rule: Mapped["AutomationRule"] = relationship(back_populates="runs")
