import uuid
from datetime import datetime

from pydantic import Field

from app.schemas.public import CamelModel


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


class WebhookProcessResponse(CamelModel):
    status: str
    event_id: str
    event_type: str | None = None


class RefundCreateRequest(CamelModel):
    amount_paise: int | None = Field(default=None, gt=0)
    reason: str = Field(min_length=3, max_length=255)


class RefundResponse(CamelModel):
    id: str
    booking_id: uuid.UUID
    payment_id: uuid.UUID
    provider_refund_id: str | None = None
    amount_paise: int
    status: str
    reason: str | None = None
    processed_at: datetime | None = None

