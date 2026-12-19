"""Admin billing routes (settings, invoices, receipts, search, export, share, GST report)
and public shared-document open endpoint."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, File, Request, Response, UploadFile, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.core.exceptions import AppError
from app.models import AdminRoleSlug, AdminUser, BillingImageKind
from app.schemas.billing import (
    BillingDocumentDetailResponse,
    BillingDocumentItem,
    BillingDocumentSearchRequest,
    BillingImageResponse,
    BillingMetaResponse,
    BillingSearchResponse,
    BookingDocumentsResponse,
    DocumentCorrectRequest,
    DocumentOpenRequest,
    DocumentShareResponse,
    DocumentVoidRequest,
    GstReportRequest,
    GstReportResponse,
    InvoiceIssueRequest,
    InvoicingConfig,
)
from app.services.billing import (
    BILLING_IMAGE_MAX_BYTES,
    add_billing_image,
    correct_invoice,
    create_or_get_booking_invoice,
    create_or_get_payment_receipt,
    create_or_get_refund_receipt,
    delete_draft_document,
    export_billing_documents_items,
    get_billing_image,
    get_billing_meta,
    get_booking_documents,
    get_document_detail,
    get_document_pdf,
    get_invoicing_config,
    issue_draft_document,
    open_shared_document_pdf,
    preview_booking_invoice_pdf,
    search_billing_documents,
    share_document,
    unshare_document,
    update_invoicing_config,
    void_document,
)
from app.services.billing_reports import build_billing_documents_xlsx, get_gst_report

admin_billing_router = APIRouter(prefix="/admin/billing", tags=["admin-billing"])
public_documents_router = APIRouter(prefix="/documents", tags=["billing-documents"])

# No roles listed => Super Admin only.
_SUPER_GUARD = require_roles()
_OPS_FIN_GUARD = require_roles(
    AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.FINANCE_MANAGER
)
_FIN_GUARD = require_roles(AdminRoleSlug.FINANCE_MANAGER)
_OPS_FIN_LEADER_GUARD = require_roles(
    AdminRoleSlug.OPERATIONS_MANAGER,
    AdminRoleSlug.FINANCE_MANAGER,
    AdminRoleSlug.TREK_LEADER,
)
_XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _pdf_response(pdf_bytes: bytes, filename: str) -> Response:
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@admin_billing_router.get("/settings", response_model=InvoicingConfig)
async def admin_get_billing_settings(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_SUPER_GUARD)],
) -> InvoicingConfig:
    return await get_invoicing_config(db)


@admin_billing_router.put("/settings", response_model=InvoicingConfig)
async def admin_update_billing_settings(
    payload: InvoicingConfig,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_SUPER_GUARD)],
) -> InvoicingConfig:
    return await update_invoicing_config(db, payload, admin=admin)


@admin_billing_router.post(
    "/images/{kind}", response_model=BillingImageResponse, status_code=status.HTTP_201_CREATED
)
async def admin_upload_billing_image(
    kind: BillingImageKind,
    file: Annotated[UploadFile, File(description="PNG, JPEG or WebP, up to 2 MB")],
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_SUPER_GUARD)],
) -> BillingImageResponse:
    """Upload a signature or stamp. Save the settings with its id to start printing it."""
    data = await file.read(BILLING_IMAGE_MAX_BYTES + 1)
    if len(data) > BILLING_IMAGE_MAX_BYTES:
        raise AppError("Use an image of 2 MB or less.", status_code=413, code="file_too_large")
    return await add_billing_image(db, kind, data, file.content_type, admin=admin)


@admin_billing_router.get("/images/{image_id}", response_model=BillingImageResponse)
async def admin_get_billing_image(
    image_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_SUPER_GUARD)],
) -> BillingImageResponse:
    return await get_billing_image(db, image_id)


@admin_billing_router.get("/meta", response_model=BillingMetaResponse)
async def admin_get_billing_meta(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_FIN_GUARD)],
) -> BillingMetaResponse:
    return await get_billing_meta(db)


@admin_billing_router.post("/documents/search", response_model=BillingSearchResponse)
async def admin_search_billing_documents(
    payload: BillingDocumentSearchRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_FIN_GUARD)],
) -> BillingSearchResponse:
    return await search_billing_documents(db, payload)


@admin_billing_router.post("/documents/export.xlsx")
async def admin_export_billing_documents_xlsx(
    payload: BillingDocumentSearchRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_FIN_GUARD)],
) -> Response:
    items = await export_billing_documents_items(db, payload)
    data = build_billing_documents_xlsx(items)
    return Response(
        content=data,
        media_type=_XLSX_MEDIA_TYPE,
        headers={
            "Content-Disposition": 'attachment; filename="billing-documents.xlsx"',
            "Cache-Control": "private, no-store",
        },
    )


@admin_billing_router.get("/documents/{doc_id}", response_model=BillingDocumentDetailResponse)
async def admin_get_billing_document(
    doc_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_FIN_GUARD)],
) -> BillingDocumentDetailResponse:
    return await get_document_detail(db, doc_id)


@admin_billing_router.get("/documents/{doc_id}/pdf")
async def admin_get_billing_document_pdf(
    doc_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_FIN_LEADER_GUARD)],
) -> Response:
    pdf_bytes, filename = await get_document_pdf(db, doc_id, admin=admin)
    return _pdf_response(pdf_bytes, filename)


@admin_billing_router.post("/bookings/{booking_id}/invoice/preview")
async def admin_preview_booking_invoice(
    booking_id: uuid.UUID,
    payload: InvoiceIssueRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_FIN_GUARD)],
) -> Response:
    pdf_bytes, filename = await preview_booking_invoice_pdf(db, booking_id, payload, admin=admin)
    return _pdf_response(pdf_bytes, filename)


@admin_billing_router.post(
    "/bookings/{booking_id}/invoice",
    response_model=BillingDocumentItem,
    status_code=status.HTTP_201_CREATED,
)
async def admin_issue_booking_invoice(
    booking_id: uuid.UUID,
    payload: InvoiceIssueRequest,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_FIN_GUARD)],
) -> BillingDocumentItem:
    item, created = await create_or_get_booking_invoice(db, booking_id, payload, admin=admin)
    if not created:
        response.status_code = status.HTTP_200_OK
    return item


@admin_billing_router.post("/documents/{doc_id}/issue", response_model=BillingDocumentItem)
async def admin_issue_draft_document(
    doc_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_FIN_GUARD)],
) -> BillingDocumentItem:
    return await issue_draft_document(db, doc_id, admin=admin)


@admin_billing_router.delete("/documents/{doc_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_draft_document(
    doc_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_FIN_GUARD)],
) -> None:
    await delete_draft_document(db, doc_id, admin=admin)


@admin_billing_router.post("/documents/{doc_id}/void", response_model=BillingDocumentItem)
async def admin_void_billing_document(
    doc_id: uuid.UUID,
    payload: DocumentVoidRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_FIN_GUARD)],
) -> BillingDocumentItem:
    return await void_document(db, doc_id, payload, admin=admin)


@admin_billing_router.post("/documents/{doc_id}/correct", response_model=BillingDocumentItem)
async def admin_correct_billing_invoice(
    doc_id: uuid.UUID,
    payload: DocumentCorrectRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_FIN_GUARD)],
) -> BillingDocumentItem:
    return await correct_invoice(db, doc_id, payload, admin=admin)


@admin_billing_router.post(
    "/payments/{payment_id}/receipt",
    response_model=BillingDocumentItem,
    status_code=status.HTTP_201_CREATED,
)
async def admin_issue_payment_receipt(
    payment_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_FIN_GUARD)],
) -> BillingDocumentItem:
    item, created = await create_or_get_payment_receipt(db, payment_id, admin=admin)
    if not created:
        response.status_code = status.HTTP_200_OK
    return item


@admin_billing_router.post(
    "/refunds/{refund_id}/receipt",
    response_model=BillingDocumentItem,
    status_code=status.HTTP_201_CREATED,
)
async def admin_issue_refund_receipt(
    refund_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_FIN_GUARD)],
) -> BillingDocumentItem:
    item, created = await create_or_get_refund_receipt(db, refund_id, admin=admin)
    if not created:
        response.status_code = status.HTTP_200_OK
    return item


@admin_billing_router.get(
    "/bookings/{booking_id}/documents", response_model=BookingDocumentsResponse
)
async def admin_get_booking_documents(
    booking_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_FIN_LEADER_GUARD)],
) -> BookingDocumentsResponse:
    return await get_booking_documents(db, booking_id, admin=admin)


@admin_billing_router.post("/documents/{doc_id}/share", response_model=DocumentShareResponse)
async def admin_share_billing_document(
    doc_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_FIN_GUARD)],
) -> DocumentShareResponse:
    return await share_document(db, doc_id, admin=admin)


@admin_billing_router.post(
    "/documents/{doc_id}/unshare", status_code=status.HTTP_204_NO_CONTENT
)
async def admin_unshare_billing_document(
    doc_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_FIN_GUARD)],
) -> None:
    await unshare_document(db, doc_id, admin=admin)


@admin_billing_router.post("/gst-report", response_model=GstReportResponse)
async def admin_get_gst_report(
    payload: GstReportRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_FIN_GUARD)],
) -> GstReportResponse:
    return await get_gst_report(db, payload)


@public_documents_router.post("/open")
async def public_open_shared_document(
    request: Request,
    payload: DocumentOpenRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Response:
    """Open an issued shared document PDF via token (rate limited per IP)."""
    pdf_bytes, filename = await open_shared_document_pdf(
        db, payload.token, client_ip=_client_ip(request)
    )
    return _pdf_response(pdf_bytes, filename)
