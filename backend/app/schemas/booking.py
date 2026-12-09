import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.schemas.public import (
    MAX_GEAR_ITEMS,
    CamelModel,
    GearAddonSchema,
    GearSelectionSchema,
    PackingCategorySchema,
    PickupPointSchema,
    check_unique_gear_lines,
)


class TravelerCreateSchema(CamelModel):
    """Participant details submitted with a booking reservation."""

    full_name: str = Field(min_length=2, max_length=150)
    age: int | None = Field(default=None, ge=1, le=120)
    gender: str | None = Field(default=None, max_length=32)
    phone: str | None = Field(default=None, max_length=32)
    emergency_contact_name: str | None = Field(default=None, max_length=150)
    emergency_contact_phone: str | None = Field(default=None, max_length=32)
    medical_notes: str | None = Field(default=None, max_length=500)


class BookingCreateRequest(CamelModel):
    """Request payload to lock seats for an open departure batch."""

    batch_id: uuid.UUID
    seat_count: int = Field(ge=1, le=20)
    lead_name: str = Field(min_length=2, max_length=150)
    lead_email: str = Field(min_length=3, max_length=255)
    lead_phone: str = Field(min_length=7, max_length=32)
    pickup_point: str | None = Field(default=None, max_length=150)
    whatsapp_opt_in: bool = False
    travelers: list[TravelerCreateSchema] = Field(default_factory=list)
    notes: str | None = Field(default=None, max_length=500)
    idempotency_key: str | None = Field(default=None, min_length=8, max_length=128)
    promo_code: str | None = Field(default=None, max_length=32)
    referral_code: str | None = Field(default=None, max_length=24)
    # Required when the trip offers packages; the package sets the per-seat price.
    package_id: str | None = Field(default=None, max_length=40)
    # Optional gear add-ons, priced by the server from the trip's rate card.
    gear: list[GearSelectionSchema] = Field(default_factory=list, max_length=MAX_GEAR_ITEMS * 2)
    _unique_gear = field_validator("gear")(check_unique_gear_lines)
    # ADVANCE pays the batch's per-seat deposit now and the rest later, when offered.
    payment_option: Literal["FULL", "ADVANCE"] = "FULL"

    @field_validator("promo_code", "referral_code", mode="before")
    @classmethod
    def blank_promo_is_none(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip().upper() or None
        return value

    @field_validator("lead_email")
    @classmethod
    def normalize_lead_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        local, sep, domain = normalized.partition("@")
        if not sep or not local or "." not in domain:
            raise ValueError("Enter a valid email address.")
        return normalized

    @field_validator("lead_name", "lead_phone")
    @classmethod
    def strip_required_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank.")
        return cleaned

    @model_validator(mode="after")
    def validate_traveler_count(self) -> "BookingCreateRequest":
        if self.travelers and len(self.travelers) != self.seat_count:
            raise ValueError("When traveler details are supplied, count must match seatCount.")
        return self


class BookingCancelRequest(CamelModel):
    """Optional reason when cancelling an unpaid reservation."""

    reason: str | None = Field(default=None, max_length=255)


class TravelerResponseSchema(CamelModel):
    id: str
    full_name: str
    age: int | None = None
    gender: str | None = None
    phone: str | None = None
    emergency_contact_name: str | None = None
    emergency_contact_phone: str | None = None


class BookingStatusHistorySchema(CamelModel):
    from_status: str | None = None
    to_status: str
    reason: str | None = None
    actor_type: str
    created_at: datetime


class BookingBatchSummarySchema(CamelModel):
    id: str
    trip_slug: str
    trip_title: str
    batch_code: str
    start_date: date
    end_date: date
    location_summary: str
    duration_label: str


class BookingReservationResponse(CamelModel):
    """Booking summary returned upon reservation creation and verified lookup."""

    id: str
    public_reference: str
    lookup_token: str | None = None
    status: str
    seat_count: int
    unit_price_inr: int
    subtotal_inr: int
    group_discount_percent: int | None = None
    group_discount_inr: int
    promo_code: str | None = None
    promo_discount_inr: int
    squad_referral_code: str | None = None
    referral_code_used: str | None = None
    referral_discount_inr: int = 0
    total_amount_inr: int
    total_formatted: str
    payment_option: str = "FULL"
    # Charged online at checkout; equals the total for full payments.
    upfront_amount_inr: int
    upfront_formatted: str
    # Still owed after the online payment; zero once collected.
    balance_due_inr: int = 0
    balance_paid_at: datetime | None = None
    currency: str
    lead_name: str
    lead_email: str
    lead_phone: str
    pickup_point: str | None = None
    package_id: str | None = None
    package_name: str | None = None
    package_pickup_location: str | None = None
    gear_addons: list[GearAddonSchema] = Field(default_factory=list)
    addons_total_inr: int = 0
    whatsapp_opt_in: bool
    reserved_until: datetime | None = None
    confirmed_at: datetime | None = None
    cancelled_at: datetime | None = None
    batch: BookingBatchSummarySchema
    # The trip's packing checklist, for the traveller's readiness list.
    packing_list: list[PackingCategorySchema] = Field(default_factory=list)
    # The trip pickup point matching this booking's boarding choice, with coordinates if set.
    meeting_point: PickupPointSchema | None = None
    travelers: list[TravelerResponseSchema]
    status_history: list[BookingStatusHistorySchema]


class PriceQuoteRequest(CamelModel):
    """Live checkout price breakdown request; nothing is reserved."""

    batch_id: uuid.UUID
    seat_count: int = Field(ge=1, le=20)
    promo_code: str | None = Field(default=None, max_length=32)
    referral_code: str | None = Field(default=None, max_length=24)
    # Required when the trip offers packages.
    package_id: str | None = Field(default=None, max_length=40)
    # Optional gear add-ons, priced by the server from the trip's rate card.
    gear: list[GearSelectionSchema] = Field(default_factory=list, max_length=MAX_GEAR_ITEMS * 2)
    _unique_gear = field_validator("gear")(check_unique_gear_lines)

    @field_validator("promo_code", "referral_code", mode="before")
    @classmethod
    def blank_promo_is_none(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip().upper() or None
        return value


class PriceQuoteResponse(CamelModel):
    """Price breakdown in whole rupees. `promoError` explains a code that does not apply."""

    batch_id: str
    seat_count: int
    package_id: str | None = None
    package_name: str | None = None
    unit_price_inr: int
    # Trip fare before discounts; add-ons are listed separately and never discounted.
    subtotal_inr: int
    group_discount_percent: int | None = None
    group_discount_inr: int
    group_discount_min_seats: int | None = None
    promo_code: str | None = None
    promo_discount_inr: int
    promo_error: str | None = None
    referral_code: str | None = None
    referral_discount_inr: int = 0
    referral_error: str | None = None
    gear_addons: list[GearAddonSchema] = Field(default_factory=list)
    addons_total_inr: int = 0
    # Discounted trip fare, without add-ons.
    fare_total_inr: int = 0
    # Payable: fare total + add-ons.
    total_inr: int
    total_formatted: str
    # Deposit for this booking when the batch offers one and it is below the fare total.
    advance_amount_inr: int | None = None
    # Charged now with ADVANCE: deposit × seats + add-ons.
    advance_total_inr: int | None = None
    balance_after_advance_inr: int | None = None


_PHONE_CHARS = set("0123456789+-() ")


class EmergencyContactUpdate(CamelModel):
    traveler_id: uuid.UUID
    name: str = Field(min_length=2, max_length=150)
    phone: str = Field(min_length=7, max_length=32)

    @field_validator("name", mode="before")
    @classmethod
    def collapse_name(cls, value: object) -> object:
        return " ".join(value.split()) if isinstance(value, str) else value

    @field_validator("phone")
    @classmethod
    def check_phone(cls, value: str) -> str:
        cleaned = value.strip()
        digits = sum(ch.isdigit() for ch in cleaned)
        if not set(cleaned) <= _PHONE_CHARS or digits < 7:
            raise ValueError("Enter a valid phone number.")
        return cleaned


class EmergencyContactsUpdateRequest(CamelModel):
    """Emergency contacts added on the booking pass after confirmation."""

    contacts: list[EmergencyContactUpdate] = Field(min_length=1, max_length=20)

    @field_validator("contacts")
    @classmethod
    def one_entry_per_traveler(
        cls, contacts: list[EmergencyContactUpdate]
    ) -> list[EmergencyContactUpdate]:
        ids = [contact.traveler_id for contact in contacts]
        if len(ids) != len(set(ids)):
            raise ValueError("Each traveller can appear only once.")
        return contacts
