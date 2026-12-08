import uuid
from datetime import datetime

from pydantic import Field, field_validator, model_validator

from app.schemas.public import CamelModel, FaqSchema

__all__ = [
    "AdminFaqCreateRequest",
    "AdminFaqResponse",
    "AdminFaqUpdateRequest",
    "FaqSchema",
]


def _strip(value: object) -> object:
    return value.strip() if isinstance(value, str) else value


class AdminFaqCreateRequest(CamelModel):
    question: str = Field(min_length=3, max_length=300)
    answer: str = Field(min_length=1, max_length=3000)
    category: str = Field(default="General", min_length=1, max_length=60)
    sort_order: int = Field(default=0, ge=0)
    is_active: bool = True

    # Strip before length checks so whitespace-only values fail min_length.
    @field_validator("question", "answer", "category", mode="before")
    @classmethod
    def strip_text(cls, value: object) -> object:
        return _strip(value)


class AdminFaqUpdateRequest(CamelModel):
    question: str | None = Field(default=None, min_length=3, max_length=300)
    answer: str | None = Field(default=None, min_length=1, max_length=3000)
    category: str | None = Field(default=None, min_length=1, max_length=60)
    sort_order: int | None = Field(default=None, ge=0)
    is_active: bool | None = None

    @field_validator("question", "answer", "category", mode="before")
    @classmethod
    def strip_text(cls, value: object) -> object:
        return _strip(value)

    @model_validator(mode="after")
    def reject_explicit_nulls(self) -> "AdminFaqUpdateRequest":
        for field in self.model_fields_set:
            if getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null.")
        return self


class AdminFaqResponse(CamelModel):
    id: uuid.UUID
    question: str
    answer: str
    category: str
    sort_order: int
    is_active: bool
    created_at: datetime
    updated_at: datetime
