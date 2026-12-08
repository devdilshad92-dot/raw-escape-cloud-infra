from typing import Literal

from pydantic import Field, field_validator

from app.schemas.public import CamelModel


class ReviewSubmitRequest(CamelModel):
    """Public "Share Your Story" submission. Saved hidden until an admin approves it."""

    author_name: str = Field(min_length=2, max_length=120)
    trip_title: str = Field(default="", max_length=200)
    rating: int = Field(ge=1, le=5)
    comment: str = Field(min_length=20, max_length=1000)
    # Optional, private: lets moderators confirm the author travelled with us.
    email: str | None = Field(default=None, max_length=255)
    # Honeypot: hidden from people, so any value means an automated submission.
    website: str | None = Field(default=None, max_length=500)

    @field_validator("author_name", "trip_title", "comment", mode="before")
    @classmethod
    def strip_text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        normalized = value.strip().lower()
        local, sep, domain = normalized.partition("@")
        if not sep or not local or "." not in domain:
            raise ValueError("Enter a valid email address.")
        return normalized


class ReviewSubmitResponse(CamelModel):
    status: Literal["PENDING_APPROVAL"] = "PENDING_APPROVAL"
    message: str
