import uuid
from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, Form, Header, Query, Response, UploadFile, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.api.deps.auth import require_roles
from app.api.deps.idempotency import require_idempotency_key
from app.core.database import get_db
from app.core.exceptions import AppError, NotFoundError
from app.integrations.s3.client import S3Presigner, get_s3_presigner
from app.integrations.whatsapp.client import NotificationGateway, get_notification_service
from app.models import AdminRoleSlug, AdminUser, Booking, StaffCapability
from app.schemas.admin_cms import (
    AdminBalancePaymentRequest,
    AdminBatchCoordinatorRequest,
    AdminBatchCoordinatorResponse,
    AdminBatchCreateRequest,
    AdminBatchFinanceResponse,
    AdminBatchRepeatRequest,
    AdminBatchResponse,
    AdminBatchUpdateRequest,
    AdminBookingRosterUpdateRequest,
    AdminBookingSearchRequest,
    AdminBookingStatusUpdateRequest,
    AdminBookingSummaryResponse,
    AdminCategoryCreateRequest,
    AdminCategoryResponse,
    AdminCategoryUpdateRequest,
    AdminCheckInUpdateRequest,
    AdminCoordinatorOption,
    AdminFinanceEntryCreateRequest,
    AdminFinanceEntryResponse,
    AdminFinanceEntryUpdateRequest,
    AdminFinancePnlResponse,
    AdminForestPermitUpdateRequest,
    AdminOfflineBookingCreateRequest,
    AdminRecordPaymentRequest,
    AdminReviewCreateRequest,
    AdminReviewResponse,
    AdminReviewUpdateRequest,
    AdminSettingsResponse,
    AdminSettingsUpdateRequest,
    AdminSocialGalleryItemCreateRequest,
    AdminSocialGalleryItemResponse,
    AdminSocialGalleryItemUpdateRequest,
    AdminTripCreateRequest,
    AdminTripResponse,
    AdminTripUpdateRequest,
    AuditLogResponse,
    OnlineBookingStatusResponse,
    OnlineBookingStatusUpdateRequest,
    PausesUpdateRequest,
)
from app.schemas.availability import CoordinatorWarning
from app.schemas.booking_import import (
    BulkImportCommitRequest,
    BulkImportPreview,
    BulkImportResult,
    RosterParseResponse,
)
from app.schemas.invitations import (
    GroupProgressResponse,
    InvitationCreateRequest,
    InvitationCreateResponse,
    InvitationListItem,
)
from app.schemas.media import IdPhotoViewUrlResponse
from app.schemas.reconciliation import (
    FinanceEntryDecisionRequest,
    ReceivablesResponse,
    ReconciliationListResponse,
    ReconciliationMarkRequest,
    ReconciliationMarkResponse,
    WebhookHistoryResponse,
)
from app.schemas.split_payments import (
    ShareLinkOut,
    ShareLinksResponse,
    SplitCollectionRequest,
    SplitSummaryResponse,
)
from app.services.admin_cms import (
    assign_batch_coordinator,
    create_admin_batch,
    create_admin_category,
    create_admin_offline_booking,
    create_admin_review,
    create_admin_social_gallery_item,
    create_admin_trip,
    delete_admin_category,
    delete_admin_review,
    delete_admin_social_gallery_item,
    delete_admin_trip,
    get_admin_settings,
    get_online_booking_status,
    list_admin_batches,
    list_admin_bookings,
    list_admin_categories,
    list_admin_reviews,
    list_admin_social_gallery_items,
    list_admin_trips,
    list_audit_logs,
    list_coordinator_options,
    list_referral_sources,
    record_admin_balance_payment,
    record_admin_payment,
    repeat_admin_batches,
    toggle_admin_booking_checkin,
    toggle_admin_forest_permit,
    update_admin_batch,
    update_admin_booking_roster,
    update_admin_booking_status,
    update_admin_category,
    update_admin_review,
    update_admin_social_gallery_item,
    update_admin_trip,
    update_online_booking_status,
    update_pauses,
    upsert_admin_settings,
)
from app.services.availability import check_coordinator_warnings
from app.services.batch_access import ensure_batch_access, is_batch_scoped
from app.services.booking_exports import (
    build_bookings_xlsx,
    build_manifest_pdf,
    load_enquiry_origins,
    load_export_bookings,
)
from app.services.booking_import import commit_import, parse_roster_rows, preview_import
from app.services.finance import (
    create_finance_entry,
    decide_finance_entry,
    delete_finance_entry,
    get_batch_finance,
    get_finance_pnl,
    issue_finance_receipt_view_url,
    list_pending_approvals,
    update_finance_entry,
)
from app.services.id_photos import issue_id_photo_view_url
from app.services.invitations import (
    create_invitations_response,
    group_progress,
    list_invitations,
    revoke_invitation,
)
from app.services.reconciliation import (
    build_receivables_xlsx,
    get_receivables,
    list_reconciliation_payments,
    list_webhook_history,
    mark_reconciliation_payments,
)
from app.services.split_payments import (
    create_links_for_owing,
    create_share_link,
    end_split,
    get_split_summary,
    record_split_collection,
    start_split,
)
from app.services.tabular_import import MAX_IMPORT_BYTES, parse_table
from app.services.waitlist import trigger_waitlist_notifications

admin_cms_router = APIRouter(prefix="/admin", tags=["admin-cms"])

_CONTENT_GUARD = require_roles(AdminRoleSlug.CONTENT_MANAGER)
_CONTENT_OR_OPS_GUARD = require_roles(
    AdminRoleSlug.CONTENT_MANAGER, AdminRoleSlug.OPERATIONS_MANAGER
)
_OPS_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER)
_OPS_OR_FINANCE_GUARD = require_roles(
    AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.FINANCE_MANAGER
)
_SUPER_ADMIN_GUARD = require_roles(AdminRoleSlug.SUPER_ADMIN)
# Trek leaders (ground staff) see batches and trips, and work the desk (check-in, forest
# permits, balance collection, offline bookings); customer data is limited to batches they
# coordinate.
_TRIPS_READ_GUARD = require_roles(
    AdminRoleSlug.CONTENT_MANAGER, AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.TREK_LEADER
)
_ROSTER_READ_GUARD = require_roles(
    AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.FINANCE_MANAGER, AdminRoleSlug.TREK_LEADER
)
_DESK_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.TREK_LEADER)
_BALANCE_GUARD = _ROSTER_READ_GUARD
# Per-user overrides (Team & Roles > Permissions) can grant or revoke these on top of the role.
_CMS_GUARD = require_roles(AdminRoleSlug.CONTENT_MANAGER, capability=StaffCapability.EDIT_CMS)
_BATCH_READ_GUARD = require_roles(
    AdminRoleSlug.OPERATIONS_MANAGER,
    AdminRoleSlug.FINANCE_MANAGER,
    AdminRoleSlug.TREK_LEADER,
    granted_by=StaffCapability.MANAGE_BATCHES,
)
_BATCH_WRITE_GUARD = require_roles(
    AdminRoleSlug.OPERATIONS_MANAGER, capability=StaffCapability.MANAGE_BATCHES
)
_ID_PHOTO_GUARD = require_roles(
    AdminRoleSlug.OPERATIONS_MANAGER, capability=StaffCapability.VIEW_ID_PHOTOS
)
_PNL_READ_GUARD = require_roles(
    AdminRoleSlug.FINANCE_MANAGER,
    granted_by=StaffCapability.MANAGE_EXPENSES,
)
_FINANCE_GUARD = require_roles(AdminRoleSlug.FINANCE_MANAGER)
_EXPENSE_GUARD = require_roles(
    AdminRoleSlug.OPERATIONS_MANAGER,
    AdminRoleSlug.FINANCE_MANAGER,
    capability=StaffCapability.MANAGE_EXPENSES,
)


@admin_cms_router.get("/settings", response_model=AdminSettingsResponse)
async def admin_get_settings(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_CMS_GUARD)],
) -> AdminSettingsResponse:
    return await get_admin_settings(db)


@admin_cms_router.put("/settings", response_model=AdminSettingsResponse)
async def admin_update_settings(
    payload: AdminSettingsUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CMS_GUARD)],
) -> AdminSettingsResponse:
    return await upsert_admin_settings(db, payload, admin=admin)


@admin_cms_router.get("/online-booking", response_model=OnlineBookingStatusResponse)
async def admin_get_online_booking_status(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_ROSTER_READ_GUARD)],
) -> OnlineBookingStatusResponse:
    return await get_online_booking_status(db)


@admin_cms_router.put("/online-booking", response_model=OnlineBookingStatusResponse)
async def admin_update_online_booking_status(
    payload: OnlineBookingStatusUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> OnlineBookingStatusResponse:
    return await update_online_booking_status(db, payload, admin=admin)


@admin_cms_router.patch("/online-booking/pauses", response_model=OnlineBookingStatusResponse)
async def admin_update_pauses(
    payload: PausesUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> OnlineBookingStatusResponse:
    """Pause or resume online payments, promo codes, squad codes, points and travel credit."""
    return await update_pauses(db, payload, admin=admin)


@admin_cms_router.get(
    "/social-gallery", response_model=list[AdminSocialGalleryItemResponse]
)
async def admin_list_social_gallery_items(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_CMS_GUARD)],
) -> list[AdminSocialGalleryItemResponse]:
    return await list_admin_social_gallery_items(db)


@admin_cms_router.post(
    "/social-gallery",
    response_model=AdminSocialGalleryItemResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_social_gallery_item(
    payload: AdminSocialGalleryItemCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CMS_GUARD)],
) -> AdminSocialGalleryItemResponse:
    return await create_admin_social_gallery_item(db, payload, admin=admin)


@admin_cms_router.patch(
    "/social-gallery/{item_id}", response_model=AdminSocialGalleryItemResponse
)
async def admin_patch_social_gallery_item(
    item_id: uuid.UUID,
    payload: AdminSocialGalleryItemUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CMS_GUARD)],
) -> AdminSocialGalleryItemResponse:
    return await update_admin_social_gallery_item(db, item_id, payload, admin=admin)


@admin_cms_router.delete(
    "/social-gallery/{item_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def admin_delete_social_gallery_item(
    item_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CMS_GUARD)],
) -> None:
    await delete_admin_social_gallery_item(db, item_id, admin=admin)


@admin_cms_router.get("/reviews", response_model=list[AdminReviewResponse])
async def admin_list_reviews(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
    pending: Annotated[bool, Query()] = False,
) -> list[AdminReviewResponse]:
    """All reviews, or only customer stories awaiting approval with `?pending=true`."""
    return await list_admin_reviews(db, pending_only=pending)


@admin_cms_router.post(
    "/reviews",
    response_model=AdminReviewResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_review(
    payload: AdminReviewCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
) -> AdminReviewResponse:
    return await create_admin_review(db, payload, admin=admin)


@admin_cms_router.patch("/reviews/{review_id}", response_model=AdminReviewResponse)
async def admin_patch_review(
    review_id: uuid.UUID,
    payload: AdminReviewUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
) -> AdminReviewResponse:
    return await update_admin_review(db, review_id, payload, admin=admin)


@admin_cms_router.delete("/reviews/{review_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_review(
    review_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
) -> None:
    await delete_admin_review(db, review_id, admin=admin)


@admin_cms_router.get("/categories", response_model=list[AdminCategoryResponse])
async def admin_list_categories(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_CONTENT_OR_OPS_GUARD)],
) -> list[AdminCategoryResponse]:
    return await list_admin_categories(db)


@admin_cms_router.post(
    "/categories",
    response_model=AdminCategoryResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_category(
    payload: AdminCategoryCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
) -> AdminCategoryResponse:
    return await create_admin_category(db, payload, admin=admin)


@admin_cms_router.patch("/categories/{category_id}", response_model=AdminCategoryResponse)
async def admin_patch_category(
    category_id: uuid.UUID,
    payload: AdminCategoryUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
) -> AdminCategoryResponse:
    return await update_admin_category(db, category_id, payload, admin=admin)


@admin_cms_router.delete(
    "/categories/{category_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def admin_delete_category(
    category_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
) -> None:
    await delete_admin_category(db, category_id, admin=admin)


@admin_cms_router.get("/trips", response_model=list[AdminTripResponse])
async def admin_list_trips(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_TRIPS_READ_GUARD)],
) -> list[AdminTripResponse]:
    return await list_admin_trips(db)


@admin_cms_router.post(
    "/trips",
    response_model=AdminTripResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_trip(
    payload: AdminTripCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_OR_OPS_GUARD)],
) -> AdminTripResponse:
    return await create_admin_trip(db, payload, admin=admin)


@admin_cms_router.patch("/trips/{trip_id}", response_model=AdminTripResponse)
async def admin_patch_trip(
    trip_id: uuid.UUID,
    payload: AdminTripUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_OR_OPS_GUARD)],
) -> AdminTripResponse:
    return await update_admin_trip(db, trip_id, payload, admin=admin)


@admin_cms_router.delete("/trips/{trip_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_trip(
    trip_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_SUPER_ADMIN_GUARD)],
) -> None:
    await delete_admin_trip(db, trip_id, admin=admin)


@admin_cms_router.get("/batches", response_model=list[AdminBatchResponse])
async def admin_list_batches(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_BATCH_READ_GUARD)],
    trip_id: Annotated[uuid.UUID | None, Query()] = None,
) -> list[AdminBatchResponse]:
    return await list_admin_batches(db, trip_id=trip_id)


@admin_cms_router.post(
    "/batches/repeat",
    response_model=list[AdminBatchResponse],
    status_code=status.HTTP_201_CREATED,
)
async def admin_repeat_batches(
    payload: AdminBatchRepeatRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BATCH_WRITE_GUARD)],
) -> list[AdminBatchResponse]:
    return await repeat_admin_batches(db, payload, admin=admin)


@admin_cms_router.post(
    "/batches",
    response_model=AdminBatchResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_batch(
    payload: AdminBatchCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BATCH_WRITE_GUARD)],
) -> AdminBatchResponse:
    return await create_admin_batch(db, payload, admin=admin)


@admin_cms_router.patch("/batches/{batch_id}", response_model=AdminBatchResponse)
async def admin_patch_batch(
    batch_id: uuid.UUID,
    payload: AdminBatchUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BATCH_WRITE_GUARD)],
    notifier: Annotated[NotificationGateway, Depends(get_notification_service)],
) -> AdminBatchResponse:
    updated = await update_admin_batch(db, batch_id, payload, admin=admin)
    # Added capacity or a reopened batch may let waitlisted travellers book.
    await trigger_waitlist_notifications(db, batch_id, notifier=notifier)
    return updated


@admin_cms_router.get("/batches/coordinators", response_model=list[AdminCoordinatorOption])
async def admin_list_batch_coordinators(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_BATCH_WRITE_GUARD)],
) -> list[AdminCoordinatorOption]:
    """Active trek leaders and operations managers who can run a departure."""
    return await list_coordinator_options(db)


@admin_cms_router.get(
    "/batches/{batch_id}/coordinator/check", response_model=list[CoordinatorWarning]
)
async def admin_check_batch_coordinator(
    batch_id: uuid.UUID,
    coordinator_id: Annotated[uuid.UUID, Query(alias="coordinatorId")],
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_BATCH_WRITE_GUARD)],
) -> list[CoordinatorWarning]:
    """Pre-check overlap and time-off warnings before saving a coordinator assignment."""
    return await check_coordinator_warnings(db, batch_id=batch_id, coordinator_id=coordinator_id)


@admin_cms_router.put(
    "/batches/{batch_id}/coordinator", response_model=AdminBatchCoordinatorResponse
)
async def admin_assign_batch_coordinator(
    batch_id: uuid.UUID,
    payload: AdminBatchCoordinatorRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BATCH_WRITE_GUARD)],
) -> AdminBatchCoordinatorResponse:
    """Assign a coordinator; overlapping departures come back as warnings, not errors."""
    return await assign_batch_coordinator(db, batch_id, payload, admin=admin)


@admin_cms_router.get("/bookings/export.xlsx")
async def admin_export_bookings_xlsx(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_OR_FINANCE_GUARD)],
    trip_id: Annotated[uuid.UUID | None, Query(alias="tripId")] = None,
    batch_id: Annotated[uuid.UUID | None, Query(alias="batchId")] = None,
    status_filter: Annotated[str | None, Query(alias="status", max_length=30)] = None,
    source: Annotated[str | None, Query(max_length=20)] = None,
    search: Annotated[str | None, Query(max_length=120)] = None,
) -> Response:
    bookings = await load_export_bookings(
        db,
        trip_id=trip_id,
        batch_id=batch_id,
        status_filter=status_filter,
        source=source,
        search=search,
    )
    origins = await load_enquiry_origins(db, bookings)
    data = await run_in_threadpool(build_bookings_xlsx, bookings, origins)
    return Response(
        content=data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="raw-escape-bookings.xlsx"'},
    )


@admin_cms_router.get("/bookings/export.pdf")
async def admin_export_bookings_pdf(
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_ROSTER_READ_GUARD)],
    trip_id: Annotated[uuid.UUID | None, Query(alias="tripId")] = None,
    batch_id: Annotated[uuid.UUID | None, Query(alias="batchId")] = None,
    status_filter: Annotated[str | None, Query(alias="status", max_length=30)] = None,
    source: Annotated[str | None, Query(max_length=20)] = None,
    search: Annotated[str | None, Query(max_length=120)] = None,
) -> Response:
    if is_batch_scoped(admin):
        if batch_id is None:
            raise AppError("Choose a departure to download its manifest.", status_code=422)
        await ensure_batch_access(db, admin, batch_id, message="Batch was not found.")
    bookings = await load_export_bookings(
        db,
        trip_id=trip_id,
        batch_id=batch_id,
        status_filter=status_filter,
        source=source,
        search=search,
        # Leaders print this for the field: nobody who is not coming may be on it.
        travelling_only=True,
    )
    data = await run_in_threadpool(build_manifest_pdf, bookings)
    return Response(
        content=data,
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="raw-escape-manifest.pdf"'},
    )


@admin_cms_router.get("/bookings", response_model=list[AdminBookingSummaryResponse])
async def admin_list_bookings(
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_ROSTER_READ_GUARD)],
    trip_id: Annotated[uuid.UUID | None, Query(alias="tripId")] = None,
    batch_id: Annotated[uuid.UUID | None, Query(alias="batchId")] = None,
    status_filter: Annotated[str | None, Query(alias="status", max_length=30)] = None,
    source: Annotated[str | None, Query(max_length=20)] = None,
    search: Annotated[str | None, Query(max_length=120)] = None,
) -> list[AdminBookingSummaryResponse]:
    return await list_admin_bookings(
        db,
        admin=admin,
        trip_id=trip_id,
        batch_id=batch_id,
        status_filter=status_filter,
        source=source,
        search=search,
    )


@admin_cms_router.post("/bookings/search", response_model=list[AdminBookingSummaryResponse])
async def admin_search_bookings(
    payload: AdminBookingSearchRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_ROSTER_READ_GUARD)],
) -> list[AdminBookingSummaryResponse]:
    """Same list as GET /bookings with the filters in the body."""
    return await admin_list_bookings(
        db, admin, payload.trip_id, payload.batch_id, payload.status, payload.source, payload.search
    )


@admin_cms_router.post("/bookings/export.xlsx")
async def admin_export_bookings_xlsx_search(
    payload: AdminBookingSearchRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_OR_FINANCE_GUARD)],
) -> Response:
    """Same workbook as the GET export with the filters in the body."""
    return await admin_export_bookings_xlsx(
        db, admin, payload.trip_id, payload.batch_id, payload.status, payload.source, payload.search
    )


@admin_cms_router.post("/bookings/export.pdf")
async def admin_export_bookings_pdf_search(
    payload: AdminBookingSearchRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_ROSTER_READ_GUARD)],
) -> Response:
    """Same manifest as the GET export with the filters in the body."""
    return await admin_export_bookings_pdf(
        db, admin, payload.trip_id, payload.batch_id, payload.status, payload.source, payload.search
    )


@admin_cms_router.get(
    "/bookings/{booking_id}/travelers/{traveler_id}/id-photo-url",
    response_model=IdPhotoViewUrlResponse,
)
async def admin_view_traveler_id_photo(
    booking_id: uuid.UUID,
    traveler_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_ID_PHOTO_GUARD)],
    presigner: Annotated[S3Presigner, Depends(get_s3_presigner)],
) -> IdPhotoViewUrlResponse:
    """Short-lived presigned GET URL so coordinators can check ID photos for forest permits."""
    return await issue_id_photo_view_url(
        db, booking_id, traveler_id, admin=admin, presigner=presigner
    )


@admin_cms_router.get("/bookings/referral-sources", response_model=list[str])
async def admin_list_referral_sources(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
    limit: Annotated[int, Query(ge=1, le=30)] = 12,
) -> list[str]:
    """Most recently used lead/referral sources, for quick-tap chips."""
    return await list_referral_sources(db, limit=limit)


@admin_cms_router.post(
    "/bookings/offline",
    response_model=AdminBookingSummaryResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_offline_booking(
    payload: AdminOfflineBookingCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
    idempotency_key: Annotated[
        str | None, Header(alias="Idempotency-Key", max_length=100)
    ] = None,
) -> AdminBookingSummaryResponse:
    return await create_admin_offline_booking(
        db, payload, admin=admin, idempotency_key=idempotency_key
    )


@admin_cms_router.post(
    "/bookings/import/preview",
    response_model=BulkImportPreview,
)
async def admin_preview_booking_import(
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
    batch_id: Annotated[uuid.UUID, Form()],
    file: Annotated[UploadFile, File()],
) -> BulkImportPreview:
    response.headers["Cache-Control"] = "no-store"
    data = await file.read(MAX_IMPORT_BYTES + 1)
    rows_raw = await run_in_threadpool(parse_table, data, file.filename or "")
    return await preview_import(db, batch_id=batch_id, rows_raw=rows_raw)


@admin_cms_router.post(
    "/bookings/import/commit",
    response_model=BulkImportResult,
    status_code=status.HTTP_201_CREATED,
)
async def admin_commit_booking_import(
    payload: BulkImportCommitRequest,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> BulkImportResult:
    response.headers["Cache-Control"] = "no-store"
    result = await commit_import(
        db,
        batch_id=payload.batch_id,
        rows=payload.rows,
        content_hash=payload.content_hash,
        confirm_duplicates=payload.confirm_duplicates,
        admin=admin,
    )
    if result.replayed:
        response.status_code = status.HTTP_200_OK
    return result


@admin_cms_router.post(
    "/imports/roster-parse",
    response_model=RosterParseResponse,
)
async def admin_parse_roster_import(
    response: Response,
    _admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
    file: Annotated[UploadFile, File()],
) -> RosterParseResponse:
    response.headers["Cache-Control"] = "no-store"
    data = await file.read(MAX_IMPORT_BYTES + 1)
    rows_raw = await run_in_threadpool(parse_table, data, file.filename or "")
    return parse_roster_rows(rows_raw)


@admin_cms_router.patch(
    "/bookings/{booking_id}/status",
    response_model=AdminBookingSummaryResponse,
)
async def admin_update_booking_status(
    booking_id: uuid.UUID,
    payload: AdminBookingStatusUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
    notifier: Annotated[NotificationGateway, Depends(get_notification_service)],
) -> AdminBookingSummaryResponse:
    updated = await update_admin_booking_status(db, booking_id, payload, admin=admin)
    if updated.status == "CANCELLED":
        await trigger_waitlist_notifications(db, updated.batch_id, notifier=notifier)
    return updated


@admin_cms_router.post(
    "/bookings/{booking_id}/balance-payment",
    response_model=AdminBookingSummaryResponse,
)
async def admin_record_balance_payment(
    booking_id: uuid.UUID,
    payload: AdminBalancePaymentRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BALANCE_GUARD)],
) -> AdminBookingSummaryResponse:
    return await record_admin_balance_payment(db, booking_id, payload, admin=admin)


@admin_cms_router.post(
    "/bookings/{booking_id}/record-payment",
    response_model=AdminBookingSummaryResponse,
)
async def admin_record_offline_payment(
    booking_id: uuid.UUID,
    payload: AdminRecordPaymentRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_OR_FINANCE_GUARD)],
) -> AdminBookingSummaryResponse:
    return await record_admin_payment(db, booking_id, payload, admin=admin)


@admin_cms_router.get(
    "/bookings/{booking_id}/split",
    response_model=SplitSummaryResponse,
)
async def admin_get_booking_split(
    booking_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_OR_FINANCE_GUARD)],
) -> SplitSummaryResponse:
    response.headers["Cache-Control"] = "no-store"
    return await get_split_summary(db, booking_id, admin=admin)


@admin_cms_router.post(
    "/bookings/{booking_id}/split",
    response_model=SplitSummaryResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_start_booking_split(
    booking_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_OR_FINANCE_GUARD)],
) -> SplitSummaryResponse:
    response.headers["Cache-Control"] = "no-store"
    return await start_split(db, booking_id, admin=admin)


@admin_cms_router.post(
    "/bookings/{booking_id}/split/collections",
    response_model=SplitSummaryResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_record_split_collection(
    booking_id: uuid.UUID,
    payload: SplitCollectionRequest,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_OR_FINANCE_GUARD)],
    idempotency_key: Annotated[str, Depends(require_idempotency_key)],
) -> SplitSummaryResponse:
    summary, replayed = await record_split_collection(
        db,
        booking_id,
        payload,
        admin=admin,
        idempotency_key=idempotency_key,
    )
    response.headers["Cache-Control"] = "no-store"
    if replayed:
        response.status_code = status.HTTP_200_OK
    return summary


@admin_cms_router.post(
    "/bookings/{booking_id}/split/end",
    response_model=SplitSummaryResponse,
)
async def admin_end_booking_split(
    booking_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_OR_FINANCE_GUARD)],
) -> SplitSummaryResponse:
    response.headers["Cache-Control"] = "no-store"
    return await end_split(db, booking_id, admin=admin)


@admin_cms_router.post(
    "/bookings/{booking_id}/split/shares/{share_id}/link",
    response_model=ShareLinkOut,
)
async def admin_create_share_payment_link(
    booking_id: uuid.UUID,
    share_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_OR_FINANCE_GUARD)],
) -> ShareLinkOut:
    from sqlalchemy import select

    from app.models import BookingShare

    response.headers["Cache-Control"] = "no-store"
    url, expires_at = await create_share_link(db, booking_id, share_id, admin=admin)
    label = await db.scalar(select(BookingShare.label).where(BookingShare.id == share_id))
    return ShareLinkOut(
        share_id=share_id,
        label=label or "",
        url=url,
        expires_at=expires_at,
    )


@admin_cms_router.post(
    "/bookings/{booking_id}/split/links",
    response_model=ShareLinksResponse,
)
async def admin_create_share_payment_links(
    booking_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_OR_FINANCE_GUARD)],
) -> ShareLinksResponse:
    response.headers["Cache-Control"] = "no-store"
    rows = await create_links_for_owing(db, booking_id, admin=admin)
    return ShareLinksResponse(
        links=[
            ShareLinkOut(share_id=sid, label=label, url=url, expires_at=expires_at)
            for sid, label, url, expires_at in rows
        ]
    )


@admin_cms_router.patch(
    "/bookings/{booking_id}/check-in",
    response_model=AdminBookingSummaryResponse,
)
async def admin_toggle_booking_checkin(
    booking_id: uuid.UUID,
    payload: AdminCheckInUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
) -> AdminBookingSummaryResponse:
    return await toggle_admin_booking_checkin(db, booking_id, payload, admin=admin)


@admin_cms_router.patch(
    "/bookings/{booking_id}/forest-permit",
    response_model=AdminBookingSummaryResponse,
)
async def admin_toggle_forest_permit(
    booking_id: uuid.UUID,
    payload: AdminForestPermitUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
) -> AdminBookingSummaryResponse:
    return await toggle_admin_forest_permit(db, booking_id, payload, admin=admin)


@admin_cms_router.patch(
    "/bookings/{booking_id}/roster",
    response_model=AdminBookingSummaryResponse,
)
async def admin_update_booking_roster(
    booking_id: uuid.UUID,
    payload: AdminBookingRosterUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> AdminBookingSummaryResponse:
    return await update_admin_booking_roster(db, booking_id, payload, admin=admin)


async def _load_admin_booking_for_invites(
    db: AsyncSession,
    booking_id: uuid.UUID,
    admin: AdminUser,
) -> Booking:
    booking = (
        await db.execute(select(Booking).where(Booking.id == booking_id))
    ).scalar_one_or_none()
    if booking is None:
        raise NotFoundError("Booking was not found.")
    await ensure_batch_access(db, admin, booking.batch_id)
    return booking


@admin_cms_router.post(
    "/bookings/{booking_id}/invitations",
    response_model=InvitationCreateResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_invitations(
    booking_id: uuid.UUID,
    payload: InvitationCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
    response: Response,
) -> InvitationCreateResponse:
    response.headers["Cache-Control"] = "no-store"
    booking = await _load_admin_booking_for_invites(db, booking_id, admin)
    return await create_invitations_response(
        db,
        booking,
        count=payload.count,
        expires_in_days=payload.expires_in_days,
        labels=payload.labels,
        created_via="STAFF",
        admin_id=admin.id,
    )


@admin_cms_router.get(
    "/bookings/{booking_id}/invitations",
    response_model=list[InvitationListItem],
)
async def admin_list_invitations(
    booking_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
) -> list[InvitationListItem]:
    booking = await _load_admin_booking_for_invites(db, booking_id, admin)
    return await list_invitations(db, booking.id)


@admin_cms_router.post(
    "/bookings/{booking_id}/invitations/{invitation_id}/revoke",
    response_model=InvitationListItem,
)
async def admin_revoke_invitation(
    booking_id: uuid.UUID,
    invitation_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
) -> InvitationListItem:
    booking = await _load_admin_booking_for_invites(db, booking_id, admin)
    return await revoke_invitation(db, booking.id, invitation_id)


@admin_cms_router.get(
    "/bookings/{booking_id}/group-progress",
    response_model=GroupProgressResponse,
)
async def admin_get_group_progress(
    booking_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
) -> GroupProgressResponse:
    booking = await _load_admin_booking_for_invites(db, booking_id, admin)
    return await group_progress(db, booking)


@admin_cms_router.get("/finance/pnl", response_model=AdminFinancePnlResponse)
async def admin_get_finance_pnl(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_PNL_READ_GUARD)],
    month: Annotated[str | None, Query(max_length=7)] = None,
) -> AdminFinancePnlResponse:
    return await get_finance_pnl(db, month=month)


@admin_cms_router.get("/finance/batches/{batch_id}", response_model=AdminBatchFinanceResponse)
async def admin_get_batch_finance(
    batch_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_EXPENSE_GUARD)],
) -> AdminBatchFinanceResponse:
    return await get_batch_finance(db, batch_id)


@admin_cms_router.post(
    "/finance/entries",
    response_model=AdminFinanceEntryResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_finance_entry(
    payload: AdminFinanceEntryCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_EXPENSE_GUARD)],
) -> AdminFinanceEntryResponse:
    return await create_finance_entry(db, payload, admin=admin)


@admin_cms_router.patch("/finance/entries/{entry_id}", response_model=AdminFinanceEntryResponse)
async def admin_update_finance_entry(
    entry_id: uuid.UUID,
    payload: AdminFinanceEntryUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_EXPENSE_GUARD)],
) -> AdminFinanceEntryResponse:
    return await update_finance_entry(db, entry_id, payload, admin=admin)


@admin_cms_router.get(
    "/finance/entries/{entry_id}/receipt-url",
    response_model=IdPhotoViewUrlResponse,
)
async def admin_get_finance_entry_receipt_url(
    entry_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_EXPENSE_GUARD)],
    presigner: Annotated[S3Presigner, Depends(get_s3_presigner)],
) -> IdPhotoViewUrlResponse:
    return await issue_finance_receipt_view_url(db, entry_id, admin=admin, presigner=presigner)


@admin_cms_router.delete("/finance/entries/{entry_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_finance_entry(
    entry_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_EXPENSE_GUARD)],
) -> Response:
    await delete_finance_entry(db, entry_id, admin=admin)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@admin_cms_router.get("/finance/approvals", response_model=list[AdminFinanceEntryResponse])
async def admin_list_finance_approvals(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_FINANCE_GUARD)],
) -> list[AdminFinanceEntryResponse]:
    return await list_pending_approvals(db)


@admin_cms_router.post(
    "/finance/entries/{entry_id}/decision",
    response_model=AdminFinanceEntryResponse,
)
async def admin_decide_finance_entry(
    entry_id: uuid.UUID,
    payload: FinanceEntryDecisionRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_FINANCE_GUARD)],
) -> AdminFinanceEntryResponse:
    return await decide_finance_entry(db, entry_id, payload, admin=admin)


@admin_cms_router.get("/finance/receivables", response_model=ReceivablesResponse)
async def admin_get_finance_receivables(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_OR_FINANCE_GUARD)],
) -> ReceivablesResponse:
    return await get_receivables(db)


@admin_cms_router.get("/finance/receivables.xlsx")
async def admin_export_finance_receivables_xlsx(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_OR_FINANCE_GUARD)],
) -> Response:
    report = await get_receivables(db)
    data = build_receivables_xlsx(report)
    return Response(
        content=data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="receivables.xlsx"'},
    )


@admin_cms_router.get("/finance/reconciliation", response_model=ReconciliationListResponse)
async def admin_list_reconciliation(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_FINANCE_GUARD)],
    from_date: Annotated[date | None, Query(alias="from")] = None,
    to_date: Annotated[date | None, Query(alias="to")] = None,
    state: Literal["open", "done", "all"] = "open",
) -> ReconciliationListResponse:
    return await list_reconciliation_payments(db, from_date=from_date, to_date=to_date, state=state)


@admin_cms_router.post(
    "/finance/reconciliation/mark",
    response_model=ReconciliationMarkResponse,
)
async def admin_mark_reconciliation(
    payload: ReconciliationMarkRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_FINANCE_GUARD)],
) -> ReconciliationMarkResponse:
    return await mark_reconciliation_payments(db, payload, admin=admin)


@admin_cms_router.get("/payments/webhooks", response_model=WebhookHistoryResponse)
async def admin_list_payment_webhooks(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_FINANCE_GUARD)],
    status_filter: Annotated[str | None, Query(alias="status", max_length=30)] = None,
    event_type: Annotated[str | None, Query(alias="type", max_length=100)] = None,
    days: Annotated[int | None, Query(ge=1, le=365)] = None,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(alias="pageSize", ge=1, le=100)] = 25,
) -> WebhookHistoryResponse:
    """List recorded payment webhook deliveries (no payloads or customer data)."""
    return await list_webhook_history(
        db,
        status_filter=status_filter,
        event_type=event_type,
        days=days,
        page=page,
        page_size=page_size,
    )


@admin_cms_router.get("/audit-logs", response_model=list[AuditLogResponse])
async def admin_list_audit_logs(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_SUPER_ADMIN_GUARD)],
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
) -> list[AuditLogResponse]:
    return await list_audit_logs(db, limit=limit)

