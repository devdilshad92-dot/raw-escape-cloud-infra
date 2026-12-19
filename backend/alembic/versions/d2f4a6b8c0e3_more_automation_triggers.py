"""more automation triggers

Revision ID: d2f4a6b8c0e3
Revises: c1e3f5a7b9d2
Create Date: 2026-12-19
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "d2f4a6b8c0e3"
down_revision: str | None = "c1e3f5a7b9d2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_NAME = "ck_automation_rules_valid_trigger"
_OLD = (
    "'LEAD_STALE', 'FOLLOWUP_OVERDUE', 'DEPARTURE_IN_DAYS', 'BALANCE_DUE_IN_DAYS',"
    " 'BOOKING_CONFIRMED', 'WAITLIST_SEATS_FREE'"
)
_NEW = "'QUOTATION_EXPIRING', 'DEPARTURE_NOT_READY', 'CANCELLATION_REFUND_DUE'"


def upgrade() -> None:
    op.drop_constraint(op.f(_NAME), "automation_rules", type_="check")
    op.create_check_constraint(op.f(_NAME), "automation_rules", f"trigger IN ({_OLD}, {_NEW})")


def downgrade() -> None:
    # Stop rather than delete rules someone wrote; remove them in the dashboard first.
    in_use = op.get_bind().scalar(
        sa.text(f"SELECT count(*) FROM automation_rules WHERE trigger IN ({_NEW})")  # noqa: S608
    )
    if in_use:
        raise RuntimeError(f"Delete the {in_use} automation rule(s) using new triggers first.")
    op.drop_constraint(op.f(_NAME), "automation_rules", type_="check")
    op.create_check_constraint(op.f(_NAME), "automation_rules", f"trigger IN ({_OLD})")
