import uuid
from datetime import datetime

from pydantic import Field, field_validator

from app.schemas.public import (
    MAX_GEAR_ITEMS,
    CamelModel,
    GearAddonSchema,
    GearSelectionSchema,
    check_unique_gear_lines,
)


class PaymentOrderCreateRequest(CamelModel):
    booking_reference: str = Field(min_length=4, max_length=32)


class PaymentOrderResponse(CamelModel):
    payment_id: str
    booking_reference: str
    provider: str
    order_id: str
    amount_paise: int
    currency: str
    key_id: str


class PaymentVerifyRequest(CamelModel):
    booking_reference: str = Field(min_length=4, max_length=32)
    razorpay_order_id: str = Field(min_length=4, max_length=120)
    razorpay_payment_id: str = Field(min_length=4, max_length=120)
    razorpay_signature: str = Field(min_length=10, max_length=256)


class PaymentVerifyResponse(CamelModel):
    booking_reference: str
    booking_status: str
    payment_status: str
    signature_verified: bool


class AddonOrderRequest(CamelModel):
    """Gear to add to a confirmed booking; prices come from the trip's rate card."""

    items: list[GearSelectionSchema] = Field(min_length=1, max_length=MAX_GEAR_ITEMS)

    _unique = field_validator("items")(check_unique_gear_lines)


class AddonOrderResponse(PaymentOrderResponse):
    addons: list[GearAddonSchema]
    addons_total_inr: int


class AddonVerifyRequest(CamelModel):
    razorpay_order_id: str = Field(min_length=4, max_length=120)
    razorpay_payment_id: str = Field(min_length=4, max_length=120)
    razorpay_signature: str = Field(min_length=10, max_length=256)


class AddonVerifyResponse(CamelModel):
    booking_reference: str
    payment_status: str
    signature_verified: bool
    # True once the gear is on the booking (now or by an earlier verify/webhook).
    addons_applied: bool
    gear_addons: list[GearAddonSchema]
    addons_total_inr: int
    total_amount_inr: int


class WebhookProcessResponse(CamelModel):
    status: str
    event_id: str
    event_type: str | None = None


class RefundCreateRequest(CamelModel):
    amount_paise: int | None = Field(default=None, gt=0)
    reason: str = Field(min_length=3, max_length=255)
    # Omit to refund the booking payment; set to a captured gear (ADDONS) payment to refund it.
    payment_id: uuid.UUID | None = None
    # The travellers are still coming: even a refund of everything paid keeps their seats.
    keep_seats: bool = False
    # Return money for this cancellation: capped at what it still owes, and the rest of the
    # group keeps its seats.
    cancellation_id: uuid.UUID | None = None


class RefundResponse(CamelModel):
    id: str
    booking_id: uuid.UUID
    payment_id: uuid.UUID
    provider_refund_id: str | None = None
    amount_paise: int
    status: str
    reason: str | None = None
    processed_at: datetime | None = None

