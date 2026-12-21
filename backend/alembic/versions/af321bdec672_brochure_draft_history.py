"""Keep prior brochure configurations on the staff-only draft."""

import sqlalchemy as sa

from alembic import op

revision = "af321bdec672"
down_revision = "b1c2d3e4f5a6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "brochure_drafts",
        sa.Column("history", sa.JSON(), nullable=False, server_default="[]"),
    )


def downgrade() -> None:
    op.drop_column("brochure_drafts", "history")
