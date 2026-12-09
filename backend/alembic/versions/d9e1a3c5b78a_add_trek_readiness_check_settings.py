"""add the trek readiness check settings

Revision ID: d9e1a3c5b78a
Revises: c8d0f2b4a679
Create Date: 2026-12-10 18:00:00.000000
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d9e1a3c5b78a"
down_revision: str | Sequence[str] | None = "c8d0f2b4a679"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Frozen defaults written into existing settings so the quiz lives in the database.
_DEFAULT_READINESS_CHECK = {
    "enabled": True,
    "heading": "Check Your Trek Readiness",
    "intro": "Answer four quick questions to see how prepared you are for this trek.",
    "submit_label": "See my result",
    "retake_label": "Start again",
    "ready_title": "You're ready",
    "borderline_title": "Almost there",
    "not_ready_title": "Build up first",
    "questions": [
        {
            "question": "How often do you exercise?",
            "options": [
                {"label": "Rarely", "weight": 0},
                {"label": "Once or twice a week", "weight": 2},
                {"label": "Three or more times a week", "weight": 3},
            ],
        },
        {
            "question": "Can you walk 10 km in a day?",
            "options": [
                {"label": "Not yet", "weight": 0},
                {"label": "Yes, with long breaks", "weight": 2},
                {"label": "Yes, comfortably", "weight": 3},
            ],
        },
        {
            "question": "Have you trekked or hiked before?",
            "options": [
                {"label": "Never", "weight": 0},
                {"label": "Once or twice", "weight": 2},
                {"label": "Several times", "weight": 3},
            ],
        },
        {
            "question": "How do you feel climbing several floors of stairs?",
            "options": [
                {"label": "Out of breath quickly", "weight": 0},
                {"label": "Fine with a short rest", "weight": 2},
                {"label": "Comfortable", "weight": 3},
            ],
        },
    ],
    "advice": [
        {
            "difficulty": None,
            "ready_min_percent": 60,
            "borderline_min_percent": 35,
            "ready_message": "You have a good base for this trek. Keep walking regularly until "
            "departure.",
            "borderline_message": "You can do this with some preparation. Add two or three "
            "brisk walks or stair sessions a week before departure.",
            "not_ready_message": "Start with an easier trek, or train for four to six weeks "
            "first. Message us and we'll suggest a plan.",
        },
        {
            "difficulty": "Easy",
            "ready_min_percent": 40,
            "borderline_min_percent": 15,
            "ready_message": "This trek suits you well. Bring good shoes and enjoy it.",
            "borderline_message": "You'll manage this easy trek. A few walks beforehand will "
            "make it more enjoyable.",
            "not_ready_message": "Even easy treks involve hours of walking. Try a few longer "
            "walks first, or message us for advice.",
        },
        {
            "difficulty": "Moderate",
            "ready_min_percent": 60,
            "borderline_min_percent": 35,
            "ready_message": "You're well prepared for a moderate trek. Keep your routine "
            "going until departure.",
            "borderline_message": "A moderate trek is within reach. Train with stairs or "
            "inclines two or three times a week for the next few weeks.",
            "not_ready_message": "This trek may feel hard right now. Build stamina for six "
            "weeks, or pick an easy trek first.",
        },
        {
            "difficulty": "Difficult",
            "ready_min_percent": 80,
            "borderline_min_percent": 60,
            "ready_message": "You have the fitness and experience this trek needs.",
            "borderline_message": "This is a demanding trek. Train for endurance and climbing "
            "over the next six weeks and talk to us about the route.",
            "not_ready_message": "We recommend completing a moderate trek before this one. "
            "Message us and we'll help you choose.",
        },
    ],
}


def upgrade() -> None:
    op.add_column("site_settings", sa.Column("readiness_check", sa.JSON(), nullable=True))
    op.execute(
        sa.text("UPDATE site_settings SET readiness_check = CAST(:cfg AS JSON)").bindparams(
            cfg=json.dumps(_DEFAULT_READINESS_CHECK)
        )
    )


def downgrade() -> None:
    op.drop_column("site_settings", "readiness_check")
