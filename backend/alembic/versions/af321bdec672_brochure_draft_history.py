"""Keep prior brochure configurations on the staff-only draft."""

import sqlalchemy as sa

from alembic import op

revision = "af321bdec672"
down_revision = "a8b9c0d1e2f3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "brochure_drafts",
        sa.Column("history", sa.JSON(), nullable=False, server_default="[]"),
    )


def downgrade() -> None:
    op.drop_column("brochure_drafts", "history")
