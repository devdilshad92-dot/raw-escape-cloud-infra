"""Excel export and GST summary report for billing documents."""

import io
from collections import defaultdict

import openpyxl
from openpyxl.styles import Font, PatternFill
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictError
from app.models import BillingDocument, BillingDocumentKind, BillingDocumentState
from app.schemas.billing import (
    BillingDocumentItem,
    GstReportRequest,
    GstReportResponse,
    GstReportRow,
    GstReportTotals,
)
from app.services.billing import get_invoicing_config
from app.services.booking_exports import sanitize_excel_cell

_KIND_LABELS = {
    BillingDocumentKind.INVOICE.value: "Invoice",
    BillingDocumentKind.PAYMENT_RECEIPT.value: "Payment receipt",
    BillingDocumentKind.REFUND_RECEIPT.value: "Refund receipt",
}
_STATE_LABELS = {
    BillingDocumentState.DRAFT.value: "Draft",
    BillingDocumentState.ISSUED.value: "Issued",
    BillingDocumentState.VOID.value: "Void",
}
_PAYMENT_STATUS_LABELS = {
    "UNPAID": "Unpaid",
    "PARTIALLY_PAID": "Partially paid",
    "PAID": "Paid",
    "PARTIALLY_REFUNDED": "Partially refunded",
    "REFUNDED": "Refunded",
}


def build_billing_documents_xlsx(items: list[BillingDocumentItem]) -> bytes:
    """Build an Excel export of filtered billing documents.

    Tax columns are included ONLY when at least one row in the result has is_gst=True.
    """
    include_tax = any(item.is_gst for item in items)

    wb = openpyxl.Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "Invoices & Receipts"

    header_fill = PatternFill(start_color="0B1F17", end_color="0B1F17", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True)

    headers = [
        "Number",
        "Type",
        "State",
        "Issue Date",
        "Booking Reference",
        "Customer",
        "Trip",
        "Batch",
        "Amount (INR)",
    ]
    if include_tax:
        headers.extend(
            [
                "Taxable (INR)",
                "CGST (INR)",
                "SGST/UTGST (INR)",
                "IGST (INR)",
            ]
        )
    headers.extend(
        [
            "Payment Status",
            "Replaces",
            "Replaced By",
            "Void Reason",
        ]
    )

    ws.append(headers)
    for cell in ws[1]:
        cell.fill = header_fill
        cell.font = header_font

    for item in items:
        row: list[object] = [
            sanitize_excel_cell(item.number or "Draft"),
            _KIND_LABELS.get(item.kind, item.kind),
            _STATE_LABELS.get(item.state, item.state),
            item.issue_date.isoformat() if item.issue_date else "",
            sanitize_excel_cell(item.booking_reference),
            sanitize_excel_cell(item.customer_name),
            sanitize_excel_cell(item.trip_title),
            sanitize_excel_cell(item.batch_code),
            item.amount_paise / 100,
        ]
        if include_tax:
            row.extend(
                [
                    item.taxable_paise / 100 if item.is_gst else 0,
                    item.cgst_paise / 100 if item.is_gst else 0,
                    item.sgst_paise / 100 if item.is_gst else 0,
                    item.igst_paise / 100 if item.is_gst else 0,
                ]
            )
        row.extend(
            [
                _PAYMENT_STATUS_LABELS.get(item.payment_status, item.payment_status),
                sanitize_excel_cell(item.replaces_number or ""),
                sanitize_excel_cell(item.replaced_by_number or ""),
                sanitize_excel_cell(item.void_reason or ""),
            ]
        )
        ws.append(row)

    for col in ws.columns:
        col_letter = col[0].column_letter
        max_len = max((len(str(cell.value or "")) for cell in col), default=10)
        ws.column_dimensions[col_letter].width = min(max(max_len + 3, 12), 40)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


async def get_gst_report(
    db: AsyncSession, payload: GstReportRequest
) -> GstReportResponse:
    """Aggregate ISSUED GST invoices by month and rate_bps."""
    config = await get_invoicing_config(db)
    if not config.gst.enabled:
        raise ConflictError("GST is not enabled.")

    docs = list(
        (
            await db.execute(
                select(BillingDocument).where(
                    BillingDocument.kind == BillingDocumentKind.INVOICE.value,
                    BillingDocument.state == BillingDocumentState.ISSUED.value,
                    BillingDocument.is_gst.is_(True),
                    BillingDocument.issue_date >= payload.date_from,
                    BillingDocument.issue_date <= payload.date_to,
                )
            )
        ).scalars()
    )

    buckets: dict[tuple[str, int], list[int]] = defaultdict(lambda: [0, 0, 0, 0, 0])
    totals = GstReportTotals()
    for doc in docs:
        if doc.issue_date is None:
            continue
        month_key = doc.issue_date.strftime("%Y-%m")
        tax_meta = (doc.snapshot or {}).get("tax") or {}
        rate_bps = int(tax_meta.get("rate_bps", 0))
        acc = buckets[(month_key, rate_bps)]
        acc[0] += doc.taxable_paise
        acc[1] += doc.cgst_paise
        acc[2] += doc.sgst_paise
        acc[3] += doc.igst_paise
        acc[4] += 1

        totals.taxable_paise += doc.taxable_paise
        totals.cgst_paise += doc.cgst_paise
        totals.sgst_paise += doc.sgst_paise
        totals.igst_paise += doc.igst_paise
        totals.count += 1

    rows = [
        GstReportRow(
            month=month_key,
            rate_bps=rate_bps,
            taxable_paise=vals[0],
            cgst_paise=vals[1],
            sgst_paise=vals[2],
            igst_paise=vals[3],
            count=vals[4],
        )
        for (month_key, rate_bps), vals in sorted(buckets.items())
    ]

    return GstReportResponse(
        date_from=payload.date_from,
        date_to=payload.date_to,
        totals=totals,
        rows=rows,
    )
