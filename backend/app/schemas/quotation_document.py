"""The customer-facing content of one issued quotation.

Saved once when a quotation is sent and never rebuilt from live data. It holds only what the
customer may see: no internal notes, supplier names or costs.
"""

from datetime import date
from typing import Any

from pydantic import Field

from app.schemas.public import CamelModel

SIMPLE_DESIGN = "SIMPLE"


class DocumentItem(CamelModel):
    label: str
    quantity: int
    unit_amount_inr: int
    amount_inr: int


class DocumentInstalment(CamelModel):
    label: str
    percent: int
    amount_inr: int
    due_date: date | None = None


class DocumentOption(CamelModel):
    key: str
    name: str = ""
    description: str = ""
    recommended: bool = False
    items: list[DocumentItem]
    subtotal_inr: int
    discount_inr: int
    total_inr: int
    schedule: list[DocumentInstalment] = Field(default_factory=list)


class DocumentDay(CamelModel):
    day: int
    title: str
    description: str = ""


class DocumentStay(CamelModel):
    city: str
    nights: int
    name: str = ""
    category: str = ""
    similar: bool = False


class DocumentPickup(CamelModel):
    name: str
    time: str = ""
    location: str | None = None


class DocumentPolicy(CamelModel):
    intro: str = ""
    paragraphs: list[str] = Field(default_factory=list)
    items: list[str] = Field(default_factory=list)


class DocumentCompany(CamelModel):
    name: str
    email: str | None = None
    phones: list[str] = Field(default_factory=list)
    whatsapp_url: str | None = None


class QuotationDocument(CamelModel):
    schema_version: int = 1
    reference: str
    revision: int
    customer_name: str
    issued_on: date
    valid_until: date
    design: str
    trip_title: str
    trip_location: str = ""
    trip_duration: str = ""
    trip_summary: str = ""
    cover_image_url: str | None = None
    start_date: date | None = None
    end_date: date | None = None
    seat_count: int
    complimentary_seats: int = 0
    options: list[DocumentOption]
    note: str = ""
    itinerary: list[DocumentDay] = Field(default_factory=list)
    stays: list[DocumentStay] = Field(default_factory=list)
    similar_property_note: str = ""
    inclusions: list[str] = Field(default_factory=list)
    exclusions: list[str] = Field(default_factory=list)
    pickup_points: list[DocumentPickup] = Field(default_factory=list)
    terms: list[str] = Field(default_factory=list)
    cancellation: DocumentPolicy | None = None
    company: DocumentCompany

    @property
    def main_option(self) -> DocumentOption:
        return next((o for o in self.options if o.recommended), self.options[0])

    def to_json(self) -> dict[str, Any]:
        return self.model_dump(mode="json", by_alias=True)
