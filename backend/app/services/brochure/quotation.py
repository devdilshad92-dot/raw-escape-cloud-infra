"""Turn a saved quotation document into template variables. Pure formatting, no database."""

from datetime import date
from typing import Any

from app.schemas.quotation_document import DocumentOption, QuotationDocument
from app.services.public_catalog import format_inr


def long_date(value: date) -> str:
    return f"{value.day} {value:%B %Y}"


def _dates(document: QuotationDocument) -> str:
    if document.start_date is None or document.end_date is None:
        return "To be scheduled"
    if document.start_date == document.end_date:
        return long_date(document.start_date)
    return f"{long_date(document.start_date)} to {long_date(document.end_date)}"


def _option(option: DocumentOption) -> dict[str, Any]:
    return {
        "key": option.key,
        "name": option.name,
        "description": option.description,
        "recommended": option.recommended,
        "items": [
            {
                "label": item.label,
                "quantity": item.quantity,
                "unit": format_inr(item.unit_amount_inr),
                "amount": format_inr(item.amount_inr),
            }
            for item in option.items
        ],
        "discount": format_inr(option.discount_inr) if option.discount_inr else None,
        "total": format_inr(option.total_inr),
        "schedule": [
            {
                "label": part.label,
                "percent": part.percent,
                "amount": format_inr(part.amount_inr),
                "due": long_date(part.due_date) if part.due_date else None,
            }
            for part in option.schedule
        ],
    }


def travellers_label(count: int, complimentary: int = 0) -> str:
    base = "1 traveller" if count == 1 else f"{count} travellers"
    if complimentary > 0:
        return f"{base} ({complimentary} complimentary)"
    return base


def quotation_view(
    document: QuotationDocument, *, state_mark: str | None = None, state_label: str | None = None
) -> dict[str, Any]:
    """`state_mark` is the badge on every page; `state_label` explains it beside the price."""
    company = document.company
    return {
        "reference": document.reference,
        "revision": document.revision,
        "customer_name": document.customer_name,
        "trip_title": document.trip_title,
        "dates": _dates(document),
        "seat_count": document.seat_count,
        "complimentary_seats": document.complimentary_seats,
        "travellers": travellers_label(document.seat_count, document.complimentary_seats),
        "valid_until": long_date(document.valid_until),
        "issued_on": long_date(document.issued_on),
        "options": [_option(option) for option in document.options],
        "note_paragraphs": [p.strip() for p in document.note.splitlines() if p.strip()],
        "terms": document.terms,
        "cancellation": document.cancellation.model_dump() if document.cancellation else None,
        "company": {
            "name": company.name,
            "lines": [line for line in (company.email, *company.phones) if line],
        },
        "state_mark": state_mark,
        "state_label": state_label,
    }
