"""Admin routes for analytics, saved reports, and Excel export."""

import uuid
from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.analytics_automation import (
    AnalyticsResponse,
    SavedReportCreateRequest,
    SavedReportResponse,
)
from app.schemas.brochure_analytics import BrochureAnalyticsResponse
from app.services.analytics import (
    build_analytics_xlsx,
    create_saved_report,
    delete_saved_report,
    get_analytics,
    list_saved_reports,
)
from app.services.brochure_analytics import get_brochure_analytics

admin_analytics_router = APIRouter(prefix="/admin/analytics", tags=["admin-analytics"])
admin_brochure_analytics_router = APIRouter(
    prefix="/admin/brochure-analytics", tags=["admin-analytics"]
)

_ANALYTICS_GUARD = require_roles(
    AdminRoleSlug.OPERATIONS_MANAGER,
    AdminRoleSlug.FINANCE_MANAGER,
)
_XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@admin_analytics_router.get("", response_model=AnalyticsResponse)
async def admin_get_analytics(
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_ANALYTICS_GUARD)],
    from_date: Annotated[date | None, Query(alias="from")] = None,
    to_date: Annotated[date | None, Query(alias="to")] = None,
    compare: Literal["previous", "none"] = Query(default="previous"),
) -> AnalyticsResponse:
    return await get_analytics(
        db,
        admin=admin,
        from_date=from_date,
        to_date=to_date,
        compare=compare,
    )


@admin_analytics_router.get("/export.xlsx")
async def admin_export_analytics_xlsx(
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_ANALYTICS_GUARD)],
    from_date: Annotated[date | None, Query(alias="from")] = None,
    to_date: Annotated[date | None, Query(alias="to")] = None,
    compare: Literal["previous", "none"] = Query(default="previous"),
) -> Response:
    report = await get_analytics(
        db,
        admin=admin,
        from_date=from_date,
        to_date=to_date,
        compare=compare,
    )
    data = await run_in_threadpool(build_analytics_xlsx, report)
    filename = (
        f"raw-escape-analytics-{report.from_date.isoformat()}-{report.to_date.isoformat()}.xlsx"
    )
    return Response(
        content=data,
        media_type=_XLSX_MEDIA_TYPE,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@admin_analytics_router.get("/saved-reports", response_model=list[SavedReportResponse])
async def admin_list_saved_reports(
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_ANALYTICS_GUARD)],
) -> list[SavedReportResponse]:
    return await list_saved_reports(db, admin=admin)


@admin_analytics_router.post(
    "/saved-reports", response_model=SavedReportResponse, status_code=status.HTTP_201_CREATED
)
async def admin_create_saved_report(
    payload: SavedReportCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_ANALYTICS_GUARD)],
) -> SavedReportResponse:
    return await create_saved_report(db, payload, admin=admin)


@admin_analytics_router.delete(
    "/saved-reports/{report_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def admin_delete_saved_report(
    report_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_ANALYTICS_GUARD)],
) -> Response:
    await delete_saved_report(db, report_id, admin=admin)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@admin_brochure_analytics_router.get("", response_model=BrochureAnalyticsResponse)
async def admin_get_brochure_analytics(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_ANALYTICS_GUARD)],
    date_from: Annotated[date | None, Query()] = None,
    date_to: Annotated[date | None, Query()] = None,
    trip_id: Annotated[uuid.UUID | None, Query()] = None,
    edition: Annotated[str | None, Query(max_length=30)] = None,
) -> BrochureAnalyticsResponse:
    """Privacy-preserving aggregate counts for public brochure PDF downloads."""
    return await get_brochure_analytics(
        db,
        date_from=date_from,
        date_to=date_to,
        trip_id=trip_id,
        edition=edition,
    )
