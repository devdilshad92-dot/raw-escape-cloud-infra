"""Public "Share Your Story" submissions, moderated in the admin Traveller Reviews tab."""

import logging

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.rate_limit import review_submit_rate_limiter
from app.models import Review
from app.schemas.review_submission import ReviewSubmitRequest, ReviewSubmitResponse

logger = logging.getLogger(__name__)

THANK_YOU_MESSAGE = (
    "Thank you for sharing your story! It will appear on the site once our team reviews it."
)


async def submit_review(
    db: AsyncSession, payload: ReviewSubmitRequest, *, client_ip: str | None
) -> ReviewSubmitResponse:
    settings = get_settings()
    review_submit_rate_limiter.check(
        f"review-submit:{client_ip or 'unknown'}",
        max_attempts=settings.review_submit_rate_limit_max_attempts,
        window_seconds=settings.review_submit_rate_limit_window_seconds,
    )

    # Honeypot tripped: answer exactly like a real submission so bots learn nothing.
    if payload.website and payload.website.strip():
        logger.info("Discarded review submission that filled the honeypot field")
        return ReviewSubmitResponse(message=THANK_YOU_MESSAGE)

    db.add(
        Review(
            author_name=payload.author_name,
            trip_title=payload.trip_title,
            rating=payload.rating,
            comment=payload.comment,
            contact_email=payload.email,
            source="CUSTOMER",
            is_active=False,
            is_verified=False,
            # Sort after admin-curated stories until a moderator changes the order.
            sort_order=1000,
        )
    )
    await db.commit()
    return ReviewSubmitResponse(message=THANK_YOU_MESSAGE)
