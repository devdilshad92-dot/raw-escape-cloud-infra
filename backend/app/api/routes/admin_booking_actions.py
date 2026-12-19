"""Admin routes for booking transfers, no-show, offline refunds, bulk ops, notes, timeline, PDF."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.core.exceptions import AppError
from app.integrations.s3.client import S3Presigner, get_s3_presigner
from app.integrations.whatsapp.client import NotificationGateway, get_notification_service
from app.models import AdminRoleSlug, AdminUser, BookingStatus, StaffCapability
from app.schemas.admin_cms import AdminBookingSummaryResponse
from app.schemas.desk import (
    PaymentLinkSharedResponse,
    PaymentProofConfirmRequest,
    PaymentProofResponse,
)
from app.schemas.media import IdPhotoViewUrlResponse
from app.schemas.productivity import (
    BookingBulkActionRequest,
    BookingBulkActionResponse,
    BookingNoShowRequest,
    BookingNoteCreateRequest,
    BookingNoteResponse,
    BookingPaymentsResponse,
    BookingTimelineEntry,
    BookingTransferRequest,
    OfflineRefundRequest,
    OfflineRefundResponse,
)
from app.services.booking_actions import (
    build_booking_receipt_pdf,
    create_booking_note,
    get_booking_payments,
    get_booking_timeline,
    list_booking_notes,
    record_offline_refund,
    run_bulk_booking_action,
    set_traveler_no_show,
    transfer_booking,
)
from app.services.desk import (
    attach_payment_proof,
    issue_payment_proof_view_url,
    mark_payment_link_shared,
)
from app.services.waitlist import trigger_waitlist_notifications

admin_booking_actions_router = APIRouter(prefix="/admin/bookings", tags=["admin-booking-actions"])

_OPS_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER)
_OPS_OR_FINANCE_GUARD = require_roles(
    AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.FINANCE_MANAGER
)
_DESK_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.TREK_LEADER)
_ROSTER_READ_GUARD = require_roles(
    AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.FINANCE_MANAGER, AdminRoleSlug.TREK_LEADER
)
_REFUND_GUARD = require_roles(
    AdminRoleSlug.FINANCE_MANAGER, capability=StaffCapability.ISSUE_REFUNDS
)


@admin_booking_actions_router.post("/bulk", response_model=BookingBulkActionResponse)
async def admin_bulk_booking_action(
    payload: BookingBulkActionRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
) -> BookingBulkActionResponse:
    return await run_bulk_booking_action(db, payload, admin=admin)


@admin_booking_actions_router.post(
    "/{booking_id}/transfer", response_model=AdminBookingSummaryResponse
)
async def admin_transfer_booking(
    booking_id: uuid.UUID,
    payload: BookingTransferRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
    notifier: Annotated[NotificationGateway, Depends(get_notification_service)],
) -> AdminBookingSummaryResponse:
    updated, old_batch_id = await transfer_booking(db, booking_id, payload, admin=admin)
    await trigger_waitlist_notifications(db, old_batch_id, notifier=notifier)
    return updated


@admin_booking_actions_router.patch(
    "/{booking_id}/no-show", response_model=AdminBookingSummaryResponse
)
async def admin_set_booking_no_show(
    booking_id: uuid.UUID,
    payload: BookingNoShowRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
) -> AdminBookingSummaryResponse:
    return await set_traveler_no_show(db, booking_id, payload, admin=admin)


@admin_booking_actions_router.post(
    "/{booking_id}/offline-refund", response_model=OfflineRefundResponse
)
async def admin_record_offline_refund(
    booking_id: uuid.UUID,
    payload: OfflineRefundRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_REFUND_GUARD)],
    notifier: Annotated[NotificationGateway, Depends(get_notification_service)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> OfflineRefundResponse:
    key = (idempotency_key or "").strip()
    if len(key) < 8 or len(key) > 64:
        raise AppError(
            "Idempotency-Key header is required and must be 8–64 characters.",
            status_code=422,
            code="validation_error",
        )
    result, batch_id = await record_offline_refund(
        db, booking_id, payload, idempotency_key=key, admin=admin
    )
    if result.booking_status == BookingStatus.REFUNDED.value and not result.idempotent_replay:
        # A full refund releases the seats; waitlisted travellers may now book.
        await trigger_waitlist_notifications(db, batch_id, notifier=notifier)
    return result


@admin_booking_actions_router.get(
    "/{booking_id}/notes", response_model=list[BookingNoteResponse]
)
async def admin_list_booking_notes(
    booking_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_ROSTER_READ_GUARD)],
) -> list[BookingNoteResponse]:
    return await list_booking_notes(db, booking_id, admin=admin)


@admin_booking_actions_router.post(
    "/{booking_id}/notes",
    response_model=BookingNoteResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_booking_note(
    booking_id: uuid.UUID,
    payload: BookingNoteCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_ROSTER_READ_GUARD)],
) -> BookingNoteResponse:
    return await create_booking_note(db, booking_id, payload, admin=admin)


@admin_booking_actions_router.get(
    "/{booking_id}/timeline", response_model=list[BookingTimelineEntry]
)
async def admin_get_booking_timeline(
    booking_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_ROSTER_READ_GUARD)],
) -> list[BookingTimelineEntry]:
    return await get_booking_timeline(db, booking_id, admin=admin)


@admin_booking_actions_router.get(
    "/{booking_id}/payments", response_model=BookingPaymentsResponse
)
async def admin_get_booking_payments(
    booking_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_ROSTER_READ_GUARD)],
) -> BookingPaymentsResponse:
    return await get_booking_payments(db, booking_id, admin=admin)


@admin_booking_actions_router.post(
    "/{booking_id}/payment-link-shared", response_model=PaymentLinkSharedResponse
)
async def admin_mark_payment_link_shared(
    booking_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_ROSTER_READ_GUARD)],
) -> PaymentLinkSharedResponse:
    return await mark_payment_link_shared(db, booking_id, admin=admin)


@admin_booking_actions_router.put(
    "/{booking_id}/payments/{payment_id}/proof",
    response_model=PaymentProofResponse,
)
async def admin_attach_payment_proof(
    booking_id: uuid.UUID,
    payment_id: uuid.UUID,
    payload: PaymentProofConfirmRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_ROSTER_READ_GUARD)],
    presigner: Annotated[S3Presigner, Depends(get_s3_presigner)],
) -> PaymentProofResponse:
    return await attach_payment_proof(
        db,
        booking_id,
        payment_id,
        payload.object_key,
        admin=admin,
        presigner=presigner,
    )


@admin_booking_actions_router.get(
    "/{booking_id}/payments/{payment_id}/proof-url",
    response_model=IdPhotoViewUrlResponse,
)
async def admin_get_payment_proof_url(
    booking_id: uuid.UUID,
    payment_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_ROSTER_READ_GUARD)],
    presigner: Annotated[S3Presigner, Depends(get_s3_presigner)],
) -> IdPhotoViewUrlResponse:
    return await issue_payment_proof_view_url(
        db, booking_id, payment_id, admin=admin, presigner=presigner
    )


@admin_booking_actions_router.get("/{booking_id}/receipt.pdf")
async def admin_get_booking_receipt_pdf(
    booking_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_OR_FINANCE_GUARD)],
) -> Response:
    pdf_bytes, reference = await build_booking_receipt_pdf(db, booking_id)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="receipt-{reference}.pdf"',
            "Cache-Control": "private, no-store",
        },
    )
