"""Trek Q&A endpoints: public questions & submissions plus admin moderation queue."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.trip_question import (
    AdminTripQuestionResponse,
    AdminTripQuestionUpdateRequest,
    TripQuestionPublicSchema,
    TripQuestionSubmitRequest,
    TripQuestionSubmitResponse,
)
from app.services.trip_questions import (
    delete_admin_question,
    list_admin_questions,
    list_public_trip_questions,
    moderate_admin_question,
    submit_trip_question,
)

public_questions_router = APIRouter(prefix="/public/trips", tags=["questions"])
admin_questions_router = APIRouter(prefix="/admin/questions", tags=["questions"])

_QA_MODERATOR_GUARD = require_roles(
    AdminRoleSlug.CONTENT_MANAGER, AdminRoleSlug.OPERATIONS_MANAGER
)


@public_questions_router.get("/{slug}/questions", response_model=list[TripQuestionPublicSchema])
async def read_trip_questions(
    slug: str,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> list[TripQuestionPublicSchema]:
    """Return approved & answered community questions for a published trip."""
    return await list_public_trip_questions(db, slug)


@public_questions_router.post(
    "/{slug}/questions",
    response_model=TripQuestionSubmitResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def create_trip_question(
    slug: str,
    payload: TripQuestionSubmitRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> TripQuestionSubmitResponse:
    """Rate-limited public question submission moderated before publication."""
    client_ip = request.client.host if request.client else None
    return await submit_trip_question(db, slug, payload, client_ip=client_ip)


@admin_questions_router.get("", response_model=list[AdminTripQuestionResponse])
async def admin_list_questions(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_QA_MODERATOR_GUARD)],
    status_filter: Annotated[str | None, Query(alias="status", max_length=20)] = None,
    trip_id: Annotated[uuid.UUID | None, Query()] = None,
) -> list[AdminTripQuestionResponse]:
    return await list_admin_questions(db, status_filter=status_filter, trip_id=trip_id)


@admin_questions_router.patch("/{question_id}", response_model=AdminTripQuestionResponse)
async def admin_update_question(
    question_id: uuid.UUID,
    payload: AdminTripQuestionUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_QA_MODERATOR_GUARD)],
) -> AdminTripQuestionResponse:
    return await moderate_admin_question(db, question_id, payload, admin=admin)


@admin_questions_router.delete("/{question_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_question(
    question_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_QA_MODERATOR_GUARD)],
) -> None:
    await delete_admin_question(db, question_id, admin=admin)

