"""Pydantic v2 contracts for WhatsApp Desk drafts, payment links, and payment proofs."""

import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import Field, field_validator

from app.schemas.public import CamelModel


class DeskDraftTravelerSchema(CamelModel):
    full_name: str = Field(default="", max_length=150)
    dob: str | None = Field(default=None, max_length=20)
    id_proof_type: str | None = Field(default=None, max_length=30)
    id_proof_number: str | None = Field(default=None, max_length=64)


class DeskDraftPayload(CamelModel):
    """Same fields as the WhatsApp Desk form, all optional."""

    booking_source: Literal["WHATSAPP", "PHONE", "WALK_IN", "INSTAGRAM"] | None = None
    lead_referral_source: str | None = Field(default=None, max_length=80)
    seat_count: int | None = Field(default=None, ge=1, le=500)
    lead_name: str | None = Field(default=None, max_length=150)
    lead_email: str | None = Field(default=None, max_length=255)
    lead_phone: str | None = Field(default=None, max_length=32)
    country_code: str | None = Field(default=None, max_length=8)
    lead_dob: str | None = Field(default=None, max_length=20)
    lead_id_proof_type: str | None = Field(default=None, max_length=30)
    lead_id_proof_number: str | None = Field(default=None, max_length=64)
    pickup_point: str | None = Field(default=None, max_length=150)
    package_id: str | None = Field(default=None, max_length=40)
    gear: dict[Annotated[str, Field(max_length=64)], int] | None = Field(
        default=None, max_length=50
    )
    travelers: list[DeskDraftTravelerSchema] | None = Field(default=None, max_length=500)
    manual_discount_inr: str | None = Field(default=None, max_length=12)
    manual_discount_reason: str | None = Field(default=None, max_length=200)
    redeem_points: str | None = Field(default=None, max_length=12)
    amount_paid_inr: str | None = Field(default=None, max_length=12)
    payment_method: Literal["UPI_DIRECT", "BANK_TRANSFER", "CASH"] | None = None
    offline_payment_note: str | None = Field(default=None, max_length=300)
    allow_overbook: bool | None = None
    notes: str | None = Field(default=None, max_length=500)


class DeskDraftWriteRequest(CamelModel):
    batch_id: uuid.UUID | None = None
    label: str = Field(min_length=1, max_length=80)
    payload: DeskDraftPayload

    @field_validator("label", mode="before")
    @classmethod
    def _strip_label(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class DeskDraftResponse(CamelModel):
    id: uuid.UUID
    batch_id: uuid.UUID | None = None
    label: str
    payload: DeskDraftPayload
    created_at: datetime
    updated_at: datetime
    expires_at: datetime


class PaymentLinkSharedResponse(CamelModel):
    ok: bool = True
    shared_at: datetime


class PaymentProofConfirmRequest(CamelModel):
    object_key: str = Field(min_length=1, max_length=300)


class PaymentProofResponse(CamelModel):
    payment_id: uuid.UUID
    has_proof: bool
