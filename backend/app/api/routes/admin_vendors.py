"""Admin routes for vendors, vendor bills, vendor payments, statements, and directory."""

import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.vendors import (
    VendorBillCreateRequest,
    VendorBillResponse,
    VendorBillUpdateRequest,
    VendorCreateRequest,
    VendorDetailResponse,
    VendorDirectoryItem,
    VendorPaymentCreateRequest,
    VendorPaymentResponse,
    VendorPaymentVoidRequest,
    VendorStatementResponse,
    VendorSummaryResponse,
    VendorUpdateRequest,
)
from app.services.vendors import (
    build_vendor_statement_xlsx,
    cancel_vendor_bill,
    create_vendor,
    create_vendor_bill,
    get_vendor_detail,
    get_vendor_statement,
    list_vendor_directory,
    list_vendors,
    record_vendor_payment,
    update_vendor,
    update_vendor_bill,
    void_vendor_payment,
)

admin_vendors_router = APIRouter(prefix="/admin/vendors", tags=["admin-vendors"])

_FINANCE_GUARD = require_roles(AdminRoleSlug.FINANCE_MANAGER)
_DIRECTORY_GUARD = require_roles(
    AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.FINANCE_MANAGER
)
_XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@admin_vendors_router.get("/directory", response_model=list[VendorDirectoryItem])
async def admin_vendor_directory(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_DIRECTORY_GUARD)],
    category: Annotated[str | None, Query(max_length=32)] = None,
) -> list[VendorDirectoryItem]:
    return await list_vendor_directory(db, category=category)


@admin_vendors_router.get("", response_model=list[VendorSummaryResponse])
async def admin_list_vendors(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_FINANCE_GUARD)],
    include_inactive: bool = False,
    category: Annotated[str | None, Query(max_length=32)] = None,
    search: Annotated[str | None, Query(max_length=120)] = None,
) -> list[VendorSummaryResponse]:
    return await list_vendors(
        db, include_inactive=include_inactive, category=category, search=search
    )


@admin_vendors_router.post(
    "", response_model=VendorSummaryResponse, status_code=status.HTTP_201_CREATED
)
async def admin_create_vendor(
    payload: VendorCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_FINANCE_GUARD)],
) -> VendorSummaryResponse:
    return await create_vendor(db, payload, admin=admin)


@admin_vendors_router.patch("/bills/{bill_id}", response_model=VendorBillResponse)
async def admin_update_vendor_bill(
    bill_id: uuid.UUID,
    payload: VendorBillUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_FINANCE_GUARD)],
) -> VendorBillResponse:
    return await update_vendor_bill(db, bill_id, payload, admin=admin)


@admin_vendors_router.post("/bills/{bill_id}/cancel", response_model=VendorBillResponse)
async def admin_cancel_vendor_bill(
    bill_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_FINANCE_GUARD)],
) -> VendorBillResponse:
    return await cancel_vendor_bill(db, bill_id, admin=admin)


@admin_vendors_router.post(
    "/bills/{bill_id}/payments",
    response_model=VendorPaymentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_record_vendor_payment(
    bill_id: uuid.UUID,
    payload: VendorPaymentCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_FINANCE_GUARD)],
    idempotency_key: Annotated[str, Header(alias="Idempotency-Key")],
) -> VendorPaymentResponse:
    return await record_vendor_payment(
        db, bill_id, payload, idempotency_key=idempotency_key, admin=admin
    )


@admin_vendors_router.post(
    "/payments/{payment_id}/void",
    response_model=VendorPaymentResponse,
)
async def admin_void_vendor_payment(
    payment_id: uuid.UUID,
    payload: VendorPaymentVoidRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_FINANCE_GUARD)],
) -> VendorPaymentResponse:
    return await void_vendor_payment(db, payment_id, payload, admin=admin)


@admin_vendors_router.get("/{vendor_id}", response_model=VendorDetailResponse)
async def admin_get_vendor(
    vendor_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_FINANCE_GUARD)],
) -> VendorDetailResponse:
    return await get_vendor_detail(db, vendor_id)


@admin_vendors_router.patch("/{vendor_id}", response_model=VendorSummaryResponse)
async def admin_update_vendor(
    vendor_id: uuid.UUID,
    payload: VendorUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_FINANCE_GUARD)],
) -> VendorSummaryResponse:
    return await update_vendor(db, vendor_id, payload, admin=admin)


@admin_vendors_router.post(
    "/{vendor_id}/bills",
    response_model=VendorBillResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_vendor_bill(
    vendor_id: uuid.UUID,
    payload: VendorBillCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_FINANCE_GUARD)],
) -> VendorBillResponse:
    return await create_vendor_bill(db, vendor_id, payload, admin=admin)


@admin_vendors_router.get("/{vendor_id}/statement", response_model=VendorStatementResponse)
async def admin_get_vendor_statement(
    vendor_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_FINANCE_GUARD)],
    from_date: Annotated[date | None, Query(alias="from")] = None,
    to_date: Annotated[date | None, Query(alias="to")] = None,
) -> VendorStatementResponse:
    return await get_vendor_statement(db, vendor_id, from_date=from_date, to_date=to_date)


@admin_vendors_router.get("/{vendor_id}/statement.xlsx")
async def admin_export_vendor_statement_xlsx(
    vendor_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_FINANCE_GUARD)],
    from_date: Annotated[date | None, Query(alias="from")] = None,
    to_date: Annotated[date | None, Query(alias="to")] = None,
) -> Response:
    statement = await get_vendor_statement(db, vendor_id, from_date=from_date, to_date=to_date)
    data = build_vendor_statement_xlsx(statement)
    filename = f"vendor-statement-{vendor_id}.xlsx"
    return Response(
        content=data,
        media_type=_XLSX_MEDIA_TYPE,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
