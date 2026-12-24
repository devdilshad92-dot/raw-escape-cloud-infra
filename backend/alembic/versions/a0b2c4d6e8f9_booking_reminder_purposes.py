"""Allow balance, roster and departure reminders as follow-up purposes.

Revision ID: a0b2c4d6e8f9
Revises: f9a1b3c5d7e8
Create Date: 2026-12-24
"""

from collections.abc import Sequence

from alembic import op

revision: str = "a0b2c4d6e8f9"
down_revision: str | Sequence[str] | None = "f9a1b3c5d7e8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD = "('ABANDONED_CHECKOUT', 'REVIEW_REQUEST', 'INACTIVE_CUSTOMER', 'QUOTE_EXPIRING')"
_NEW = (
    "('ABANDONED_CHECKOUT', 'REVIEW_REQUEST', 'INACTIVE_CUSTOMER', 'QUOTE_EXPIRING', "
    "'BALANCE_REMINDER', 'ROSTER_REMINDER', 'DEPARTURE_UPDATE')"
)


def _purpose_check(values: str) -> None:
    op.drop_constraint(op.f("ck_message_log_valid_purpose"), "message_log", type_="check")
    op.create_check_constraint(
        op.f("ck_message_log_valid_purpose"),
        "message_log",
        f"purpose IS NULL OR purpose IN {values}",
    )


def upgrade() -> None:
    _purpose_check(_NEW)


def downgrade() -> None:
    # The reminders stay in the log as plain manual messages.
    op.execute(
        "UPDATE message_log SET purpose = NULL "
        "WHERE purpose IN ('BALANCE_REMINDER', 'ROSTER_REMINDER', 'DEPARTURE_UPDATE')"
    )
    _purpose_check(_OLD)
