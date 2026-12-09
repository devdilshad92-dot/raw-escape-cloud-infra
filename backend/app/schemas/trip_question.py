from datetime import datetime
from typing import Literal

from pydantic import Field, field_validator

from app.schemas.public import CamelModel


def _collapse(value: object) -> object:
    return " ".join(value.split()) if isinstance(value, str) else value


class TripQuestionSubmitRequest(CamelModel):
    """Public "Ask an Expedition Leader" question payload."""

    asker_name: str = Field(min_length=2, max_length=120)
    asker_email: str | None = Field(default=None, max_length=255)
    question_text: str = Field(min_length=8, max_length=600)
    # Hidden honeypot field; legitimate visitors leave it blank.
    website: str | None = Field(default=None, max_length=200)

    _name = field_validator("asker_name", mode="before")(_collapse)

    @field_validator("question_text", mode="before")
    @classmethod
    def strip_question(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("asker_email", mode="before")
    @classmethod
    def validate_optional_email(cls, value: object) -> str | None:
        if value is None or (isinstance(value, str) and not value.strip()):
            return None
        if not isinstance(value, str):
            raise ValueError("Enter a valid email address.")
        normalized = value.strip().lower()
        local, sep, domain = normalized.partition("@")
        if not sep or not local or "." not in domain:
            raise ValueError("Enter a valid email address.")
        return normalized


class TripQuestionSubmitResponse(CamelModel):
    message: str


class TripQuestionPublicSchema(CamelModel):
    """Answered & approved trek Q&A entry; private asker email is never exposed."""

    id: str
    asker_name: str
    question_text: str
    answer_text: str
    answered_at: datetime | None = None
    created_at: datetime


class AdminTripQuestionResponse(CamelModel):
    id: str
    trip_id: str
    trip_slug: str
    trip_title: str
    asker_name: str
    asker_email: str | None = None
    question_text: str
    answer_text: str | None = None
    answered_at: datetime | None = None
    status: str
    is_published: bool
    created_at: datetime
    updated_at: datetime


class AdminTripQuestionUpdateRequest(CamelModel):
    answer_text: str | None = Field(default=None, max_length=2000)
    status: Literal["PENDING", "APPROVED", "REJECTED"] | None = None
    is_published: bool | None = None

    @field_validator("answer_text", mode="before")
    @classmethod
    def strip_answer(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value

