import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.core.clock import today_ist
from app.schemas.booking import check_phone_text
from app.schemas.public import CamelModel

CANVAS_WIDTH = 1000
CANVAS_HEIGHT = 400
_MAX_POINTS = 4000
_MIN_POINTS = 8


class WaiverWriteRequest(CamelModel):
    title: str = Field(min_length=3, max_length=150)
    body: str = Field(min_length=100, max_length=30_000)
    guardian_statement: str = Field(min_length=20, max_length=3000)

    @field_validator("title", "body", "guardian_statement", mode="before")
    @classmethod
    def _strip(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class WaiverTextSchema(CamelModel):
    """What the signer reads."""

    id: uuid.UUID
    version: int
    title: str
    body: str
    guardian_statement: str


class WaiverVersionResponse(CamelModel):
    id: uuid.UUID
    version: int | None = None
    status: str
    title: str
    body: str
    guardian_statement: str
    published_at: datetime | None = None
    signature_count: int = 0


class WaiverTravelerStatus(CamelModel):
    traveler_id: uuid.UUID
    full_name: str
    signed: bool
    signed_at: datetime | None = None
    # They signed, then their name or age changed.
    needs_new_signature: bool = False
    # Null when neither the date of birth nor the age is known.
    is_minor: bool | None = None


class BookingWaiversResponse(CamelModel):
    """`waiver` is null while no waiver is published; nobody needs to sign then."""

    waiver: WaiverTextSchema | None = None
    can_sign: bool = False
    unnamed_seats: int = 0
    travelers: list[WaiverTravelerStatus] = Field(default_factory=list)


class WaiverSignRequest(CamelModel):
    # The version the signer read; refused when a newer one has replaced it.
    waiver_id: uuid.UUID
    agreed: Literal[True]
    signer_name: str = Field(min_length=2, max_length=150)
    signature_kind: Literal["DRAWN", "TYPED"]
    strokes: list[list[int]] = Field(default_factory=list, max_length=80)
    # Asked for when the booking has neither a date of birth nor an age.
    date_of_birth: date | None = None
    guardian_relationship: str | None = Field(default=None, min_length=2, max_length=40)
    guardian_phone: str | None = Field(default=None, min_length=7, max_length=32)

    @field_validator("signer_name", "guardian_relationship", mode="before")
    @classmethod
    def _collapse(cls, value: object) -> object:
        return (" ".join(value.split()) or None) if isinstance(value, str) else value

    @field_validator("guardian_phone")
    @classmethod
    def _phone(cls, value: str | None) -> str | None:
        return check_phone_text(value) if value else None

    @field_validator("date_of_birth")
    @classmethod
    def _born_before_today(cls, value: date | None) -> date | None:
        if value is not None and (value >= today_ist() or value.year < 1900):
            raise ValueError("Enter a valid date of birth.")
        return value

    @model_validator(mode="after")
    def _real_drawing(self) -> "WaiverSignRequest":
        if self.signature_kind == "TYPED":
            self.strokes = []
            return self
        points = 0
        for line in self.strokes:
            if len(line) % 2:
                raise ValueError("The drawing is not valid.")
            points += len(line) // 2
            if any(not 0 <= x <= CANVAS_WIDTH for x in line[::2]) or any(
                not 0 <= y <= CANVAS_HEIGHT for y in line[1::2]
            ):
                raise ValueError("The drawing is not valid.")
        if points < _MIN_POINTS:
            raise ValueError("Draw your signature, or type it instead.")
        if points > _MAX_POINTS:
            raise ValueError("That drawing is too detailed. Clear it and sign again.")
        return self
