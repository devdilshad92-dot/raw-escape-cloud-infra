"""Public submission and admin moderation services for trek Q&A."""

import logging
import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import get_settings
from app.core.exceptions import ConflictError, NotFoundError
from app.core.rate_limit import question_submit_rate_limiter
from app.models import AdminUser, AuditLog, Trip, TripQuestion
from app.models.trip import publicly_listed
from app.schemas.trip_question import (
    AdminTripQuestionResponse,
    AdminTripQuestionUpdateRequest,
    TripQuestionPublicSchema,
    TripQuestionSubmitRequest,
    TripQuestionSubmitResponse,
)

logger = logging.getLogger(__name__)

QUESTION_SUBMIT_MESSAGE = (
    "Thank you! Your question has been sent to our trek leaders and will appear once answered."
)


def _map_public_question(row: TripQuestion) -> TripQuestionPublicSchema:
    return TripQuestionPublicSchema(
        id=str(row.id),
        asker_name=row.asker_name,
        question_text=row.question_text,
        answer_text=row.answer_text or "",
        answered_at=row.answered_at,
        created_at=row.created_at,
    )


def _map_admin_question(row: TripQuestion) -> AdminTripQuestionResponse:
    return AdminTripQuestionResponse(
        id=str(row.id),
        trip_id=str(row.trip_id),
        trip_slug=row.trip.slug,
        trip_title=row.trip.title,
        asker_name=row.asker_name,
        asker_email=row.asker_email,
        question_text=row.question_text,
        answer_text=row.answer_text,
        answered_at=row.answered_at,
        status=row.status,
        is_published=row.is_published,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


async def list_public_trip_questions(
    db: AsyncSession, trip_slug: str
) -> list[TripQuestionPublicSchema]:
    """Return answered, approved, published questions for a published trip."""
    trip = (
        await db.execute(
            select(Trip).where(Trip.slug == trip_slug, publicly_listed())
        )
    ).scalar_one_or_none()
    if trip is None:
        raise NotFoundError(f"Trip '{trip_slug}' was not found.")

    rows = (
        (
            await db.execute(
                select(TripQuestion)
                .where(
                    TripQuestion.trip_id == trip.id,
                    TripQuestion.status == "APPROVED",
                    TripQuestion.is_published.is_(True),
                    TripQuestion.answer_text.is_not(None),
                    TripQuestion.answer_text != "",
                )
                .order_by(TripQuestion.answered_at.desc(), TripQuestion.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return [_map_public_question(row) for row in rows]


async def submit_trip_question(
    db: AsyncSession,
    trip_slug: str,
    payload: TripQuestionSubmitRequest,
    *,
    client_ip: str | None,
) -> TripQuestionSubmitResponse:
    settings = get_settings()
    question_submit_rate_limiter.check(
        f"question-submit:{client_ip or 'unknown'}",
        max_attempts=settings.question_submit_rate_limit_max_attempts,
        window_seconds=settings.question_submit_rate_limit_window_seconds,
    )

    trip = (
        await db.execute(
            select(Trip).where(Trip.slug == trip_slug, publicly_listed())
        )
    ).scalar_one_or_none()
    if trip is None:
        raise NotFoundError(f"Trip '{trip_slug}' was not found.")

    # Honeypot tripped: answer cleanly like a genuine submission without persisting.
    if payload.website and payload.website.strip():
        logger.info("Discarded trek Q&A submission that filled the honeypot field")
        return TripQuestionSubmitResponse(message=QUESTION_SUBMIT_MESSAGE)

    db.add(
        TripQuestion(
            trip_id=trip.id,
            asker_name=payload.asker_name,
            asker_email=payload.asker_email,
            question_text=payload.question_text,
            status="PENDING",
            is_published=False,
        )
    )
    await db.commit()
    return TripQuestionSubmitResponse(message=QUESTION_SUBMIT_MESSAGE)


async def list_admin_questions(
    db: AsyncSession,
    *,
    status_filter: str | None = None,
    trip_id: uuid.UUID | None = None,
) -> list[AdminTripQuestionResponse]:
    stmt = (
        select(TripQuestion)
        .options(selectinload(TripQuestion.trip))
        .order_by(TripQuestion.created_at.desc())
    )
    if status_filter:
        stmt = stmt.where(TripQuestion.status == status_filter.strip().upper())
    if trip_id is not None:
        stmt = stmt.where(TripQuestion.trip_id == trip_id)

    rows = (await db.execute(stmt)).scalars().all()
    return [_map_admin_question(row) for row in rows]


async def moderate_admin_question(
    db: AsyncSession,
    question_id: uuid.UUID,
    payload: AdminTripQuestionUpdateRequest,
    *,
    admin: AdminUser,
) -> AdminTripQuestionResponse:
    row = (
        await db.execute(
            select(TripQuestion)
            .options(selectinload(TripQuestion.trip))
            .where(TripQuestion.id == question_id)
        )
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Trip question was not found.")

    fields = payload.model_fields_set
    if "answer_text" in fields:
        row.answer_text = payload.answer_text
        if payload.answer_text:
            row.answered_by_admin_id = admin.id
            row.answered_at = datetime.now(UTC)

    if "status" in fields and payload.status is not None:
        row.status = payload.status
        if payload.status == "REJECTED":
            row.is_published = False

    if "is_published" in fields and payload.is_published is not None:
        row.is_published = payload.is_published
    elif payload.status == "APPROVED" and "is_published" not in fields:
        row.is_published = True

    if (row.status == "APPROVED" or row.is_published) and not (row.answer_text or "").strip():
        raise ConflictError("Provide an answer before approving or publishing a question.")

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="trip_question.moderated",
            resource_type="trip_question",
            resource_id=str(row.id),
            details={"status": row.status, "is_published": row.is_published},
        )
    )
    await db.commit()
    await db.refresh(row)
    return _map_admin_question(row)


async def delete_admin_question(
    db: AsyncSession,
    question_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> None:
    row = await db.scalar(select(TripQuestion).where(TripQuestion.id == question_id))
    if row is None:
        raise NotFoundError("Trip question was not found.")

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="trip_question.deleted",
            resource_type="trip_question",
            resource_id=str(row.id),
            details={"trip_id": str(row.trip_id)},
        )
    )
    await db.delete(row)
    await db.commit()

