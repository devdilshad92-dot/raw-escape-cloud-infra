"""Render billing document snapshots (invoice, payment/refund receipts) to HTML and PDF."""

import base64
import re
from datetime import date
from typing import Any

from markupsafe import Markup
from starlette.concurrency import run_in_threadpool

from app.core.config import get_settings
from app.services.brochure.context import absolute_image_url
from app.services.brochure.image_fetch import fetch_image_as_data_uri
from app.services.brochure.renderer import _jinja_env, _read_css, font_faces_css
from app.services.brochure.service import _to_pdf
from app.services.public_catalog import format_paise


def png_data_uri(data: bytes) -> str:
    return "data:image/png;base64," + base64.b64encode(data).decode("ascii")


def format_display_date(value: date | str | None) -> str:
    if not value:
        return "—"
    parsed = date.fromisoformat(value) if isinstance(value, str) else value
    return f"{parsed.day} {parsed:%b %Y}"


def _payment_status_text(totals: dict[str, Any]) -> str:
    total_paise = int(totals.get("total_paise", 0))
    paid_paise = int(totals.get("paid_paise", 0))
    refunded_paise = int(totals.get("refunded_paise", 0))
    balance_paise = int(totals.get("balance_paise", 0))
    if refunded_paise > 0 and refunded_paise >= paid_paise:
        return "Refunded"
    if refunded_paise > 0:
        return "Partially refunded"
    settled_paise = paid_paise + int(totals.get("credit_paise", 0))
    if settled_paise <= 0:
        return "Unpaid"
    if balance_paise > 0 or settled_paise < total_paise:
        return "Partially paid"
    return "Paid in full"


def _build_template_context(
    *,
    kind: str,
    state: str,
    doc_number: str | None,
    issue_date: date | None,
    void_reason: str | None,
    snapshot: dict[str, Any],
    logo_data_uri: str | None,
    for_pdf: bool,
    images: dict[str, str],
) -> dict[str, Any]:
    business = snapshot.get("business") or {}
    customer = snapshot.get("customer") or {}
    trip = snapshot.get("trip") or {}
    totals_raw = snapshot.get("totals") or {}

    lines = [
        {
            "description": line.get("description", ""),
            "detail": line.get("detail"),
            "quantity": line.get("quantity", 1),
            "unit_formatted": (
                format_paise(int(line["unit_paise"]))
                if line.get("unit_paise") is not None
                else None
            ),
            "amount_formatted": format_paise(int(line.get("amount_paise", 0))),
        }
        for line in (snapshot.get("lines") or [])
    ]
    discounts = [
        {
            "label": d.get("label", "Discount"),
            "amount_formatted": format_paise(int(d.get("amount_paise", 0))),
        }
        for d in (snapshot.get("discounts") or [])
    ]

    totals = {
        "total_paise": int(totals_raw.get("total_paise", 0)),
        "paid_paise": int(totals_raw.get("paid_paise", 0)),
        "refunded_paise": int(totals_raw.get("refunded_paise", 0)),
        "balance_paise": int(totals_raw.get("balance_paise", 0)),
        "credit_paise": int(totals_raw.get("credit_paise", 0)),
        "total_formatted": format_paise(int(totals_raw.get("total_paise", 0))),
        "credit_formatted": format_paise(int(totals_raw.get("credit_paise", 0))),
        "paid_formatted": format_paise(int(totals_raw.get("paid_paise", 0))),
        "refunded_formatted": format_paise(int(totals_raw.get("refunded_paise", 0))),
        "balance_formatted": format_paise(int(totals_raw.get("balance_paise", 0))),
        "as_on_label": format_display_date(totals_raw.get("as_on_date") or issue_date),
    }

    tax_raw = snapshot.get("tax")
    tax: dict[str, Any] | None = None
    if tax_raw:
        tax = {
            **tax_raw,
            "taxable_formatted": format_paise(int(tax_raw.get("taxable_paise", 0))),
            "cgst_formatted": format_paise(int(tax_raw.get("cgst_paise", 0))),
            "sgst_formatted": format_paise(int(tax_raw.get("sgst_paise", 0))),
            "igst_formatted": format_paise(int(tax_raw.get("igst_paise", 0))),
            "total_formatted": format_paise(int(tax_raw.get("total_paise", 0))),
        }

    receipt_raw = snapshot.get("receipt") or {}
    receipt = {
        "amount_formatted": format_paise(int(receipt_raw.get("amount_paise", 0))),
        "date_label": format_display_date(receipt_raw.get("date_received")),
        "method_label": receipt_raw.get("method_label", ""),
        "reference": receipt_raw.get("reference"),
        "description": receipt_raw.get("description"),
    }

    refund_raw = snapshot.get("refund") or {}
    refund = {
        "amount_formatted": format_paise(int(refund_raw.get("amount_paise", 0))),
        "date_label": format_display_date(refund_raw.get("date_processed")),
        "original_method_label": refund_raw.get("original_method_label", ""),
        "paid_by_label": refund_raw.get("paid_by_label"),
        "reference": refund_raw.get("reference"),
        "reason": refund_raw.get("reason"),
    }

    trip_ctx = {
        "title": trip.get("title", ""),
        "batch_code": trip.get("batch_code", ""),
        "dates_label": (
            f"{format_display_date(trip.get('start_date'))} – "
            f"{format_display_date(trip.get('end_date'))}"
            if trip.get("start_date") != trip.get("end_date")
            else format_display_date(trip.get("start_date"))
        ),
        "package_name": trip.get("package_name"),
        "seat_count": trip.get("seat_count", 1),
    }

    return {
        "kind": kind,
        "state": state,
        "title": snapshot.get("title", "Invoice"),
        "subtitle": snapshot.get("subtitle"),
        "doc_number": doc_number,
        "issue_date_label": format_display_date(issue_date),
        "booking_reference": snapshot.get("booking_reference", ""),
        "fy_label": snapshot.get("fy_label"),
        "replaces_number": snapshot.get("replaces_number"),
        "void_reason": void_reason,
        "business": business,
        "customer": customer,
        "trip": trip_ctx,
        "lines": lines,
        "discounts": discounts,
        "totals": totals,
        "tax": tax,
        "tax_note_line": snapshot.get("tax_note_line"),
        "notes": snapshot.get("notes"),
        "receipt": receipt,
        "refund": refund,
        "payment_status_label": _payment_status_text(totals),
        "show_payment_instructions": kind == "INVOICE" and totals["balance_paise"] > 0,
        "logo_data_uri": logo_data_uri,
        # A draft is not a signed document, so it never carries the signature.
        "signatory": business.get("signatory") if state != "DRAFT" else None,
        "signature_uri": images.get("signature_image_id"),
        "stamp_uri": images.get("stamp_image_id"),
        "font_faces_css": Markup(font_faces_css(inline=not for_pdf)),
        "billing_css": Markup(_read_css("billing_document.css")),
    }


def render_billing_document_html(
    *,
    kind: str,
    state: str,
    doc_number: str | None,
    issue_date: date | None,
    void_reason: str | None,
    snapshot: dict[str, Any],
    for_pdf: bool = True,
    images: dict[str, str] | None = None,
) -> str:
    """Render billing snapshot HTML (fetches logo safely; omits it on failure)."""
    logo_url = (snapshot.get("business") or {}).get("logo_url")
    safe_url = absolute_image_url(logo_url, get_settings().public_site_url)
    logo_data_uri = fetch_image_as_data_uri(safe_url) if (for_pdf and safe_url) else None

    ctx = _build_template_context(
        kind=kind,
        state=state,
        doc_number=doc_number,
        issue_date=issue_date,
        void_reason=void_reason,
        snapshot=snapshot,
        logo_data_uri=logo_data_uri,
        for_pdf=for_pdf,
        images=images or {},
    )
    return _jinja_env().get_template("billing_document.html.j2").render(**ctx)


async def render_billing_document_pdf(
    *,
    kind: str,
    state: str,
    doc_number: str | None,
    issue_date: date | None,
    void_reason: str | None,
    snapshot: dict[str, Any],
    images: dict[str, str] | None = None,
) -> bytes:
    """Render a billing document snapshot to A4 PDF bytes using the brochure engine."""
    html = await run_in_threadpool(
        render_billing_document_html,
        kind=kind,
        state=state,
        doc_number=doc_number,
        issue_date=issue_date,
        void_reason=void_reason,
        snapshot=snapshot,
        for_pdf=True,
        images=images,
    )
    return await _to_pdf(html)


def billing_pdf_filename(doc_number: str | None, kind: str) -> str:
    """Safe filename containing only the document number (or 'draft' when unnumbered)."""
    if doc_number:
        safe = re.sub(r"[^A-Za-z0-9-]", "", doc_number)[:32]
        if safe:
            return f"{safe}.pdf"
    return "draft.pdf" if kind == "INVOICE" else "document.pdf"
