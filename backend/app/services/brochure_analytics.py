"""Privacy-preserving brochure download recording and SQL-aggregated reporting.

Measurement rule: count successful public PDF responses on the server after the PDF is
produced and right before returning it (so in-memory render-cache hits count, while
failures, 404s, hidden editions, admin previews, and Studio exports do not). Browser-cache
repeats within 5 minutes never reach the server and are not counted. Counts represent PDF
downloads, not unique people, and do not prove the file was opened.

No personal data is stored (no IP, user agent, email, phone, or user IDs).
"""

import logging
import uuid
from datetime import date, timedelta

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.core.exceptions import AppError
from app.models import BrochureDownloadDaily, Trip
from app.schemas.brochure_analytics import (
    BrochureAnalyticsResponse,
    BrochureDailyStat,
    BrochureEditionStat,
    BrochureSourceStat,
    BrochureTripStat,
)

logger = logging.getLogger(__name__)

TRIP_DESIGN_EDITION = "TRIP_DESIGN"
MAX_RANGE_DAYS = 366
TOP_TRIPS_LIMIT = 10

MEASUREMENT_NOTE = (
    "Counts successful PDF downloads served by the website. Repeat downloads from the same "
    "browser within 5 minutes, admin previews and Studio exports are not counted. "
    "These are downloads, not unique people."
)

EDITION_LABELS: dict[str, str] = {
    TRIP_DESIGN_EDITION: "Trip design (default)",
    "EMERALD_EXPEDITION": "Emerald Expedition",
    "DESERT_ROYAL": "Desert Royal",
    "ALPINE_SNOW": "Alpine Snow",
    "EDITORIAL_HERITAGE": "Editorial Heritage",
    "ALPINE_MINIMAL": "Alpine Minimal",
    "MIDNIGHT_EXPEDITION": "Midnight Expedition",
    "COASTAL_MONSOON": "Coastal Monsoon",
    "HIMALAYAN_SUNRISE": "Himalayan Sunrise",
    "MISTY_HIGHLANDS": "Misty Highlands",
    "NOMAD_JOURNAL": "Nomad Journal",
    "SIGNATURE_EDITORIAL": "Raw Escape Signature",
}


def edition_label(edition: str) -> str | None:
    return EDITION_LABELS.get(edition)


def _resolve_range(date_from: date | None, date_to: date | None) -> tuple[date, date]:
    today = today_ist()
    end = date_to or today
    start = date_from or (end - timedelta(days=29))
    if end < start:
        raise AppError("date_to must be on or after date_from.", status_code=422)
    if start.year < 2000 or end.year > 2100:
        raise AppError("Choose dates between 2000 and 2100.", status_code=422)
    if (end - start).days + 1 > MAX_RANGE_DAYS:
        raise AppError(f"Date range cannot exceed {MAX_RANGE_DAYS} days.", status_code=422)
    return start, end


async def _upsert_brochure_download(
    db: AsyncSession,
    *,
    day: date,
    trip_id: uuid.UUID,
    edition: str,
    source: str,
) -> None:
    bind = db.get_bind()
    dialect_name = bind.dialect.name if bind is not None else ""
    insert_fn = pg_insert if dialect_name == "postgresql" else sqlite_insert
    stmt = insert_fn(BrochureDownloadDaily).values(
        day=day,
        trip_id=trip_id,
        edition=edition,
        source=source,
        download_count=1,
    )
    stmt = stmt.on_conflict_do_update(
        index_elements=["day", "trip_id", "edition", "source"],
        set_={"download_count": BrochureDownloadDaily.download_count + 1},
    )
    await db.execute(stmt)


async def record_public_brochure_download(
    db: AsyncSession,
    trip_id: uuid.UUID,
    edition: str,
    source: str,
) -> None:
    """Atomically increment today's (IST) brochure download counter without blocking the PDF."""
    try:
        day = today_ist()
        async with db.begin_nested():
            await _upsert_brochure_download(
                db,
                day=day,
                trip_id=trip_id,
                edition=edition,
                source=source,
            )
        await db.commit()
    except Exception as exc:
        logger.warning("Failed to record brochure download metric (%s).", type(exc).__name__)


async def get_brochure_analytics(
    db: AsyncSession,
    *,
    date_from: date | None = None,
    date_to: date | None = None,
    trip_id: uuid.UUID | None = None,
    edition: str | None = None,
) -> BrochureAnalyticsResponse:
    """Return SQL-aggregated brochure download metrics for the requested IST date window."""
    start, end = _resolve_range(date_from, date_to)
    span_days = (end - start).days + 1
    prev_to = start - timedelta(days=1)
    prev_from = prev_to - timedelta(days=span_days - 1)

    normalized_edition = edition.strip().upper() if edition and edition.strip() else None

    def _apply_filters(stmt, start_day: date, end_day: date):
        stmt = stmt.where(
            BrochureDownloadDaily.day >= start_day,
            BrochureDownloadDaily.day <= end_day,
        )
        if trip_id is not None:
            stmt = stmt.where(BrochureDownloadDaily.trip_id == trip_id)
        if normalized_edition is not None:
            stmt = stmt.where(BrochureDownloadDaily.edition == normalized_edition)
        return stmt

    total = int(
        await db.scalar(
            _apply_filters(
                select(func.coalesce(func.sum(BrochureDownloadDaily.download_count), 0)),
                start,
                end,
            )
        )
        or 0
    )

    previous_total = int(
        await db.scalar(
            _apply_filters(
                select(func.coalesce(func.sum(BrochureDownloadDaily.download_count), 0)),
                prev_from,
                prev_to,
            )
        )
        or 0
    )

    edition_rows = (
        await db.execute(
            _apply_filters(
                select(
                    BrochureDownloadDaily.edition,
                    func.coalesce(func.sum(BrochureDownloadDaily.download_count), 0).label("dl"),
                ),
                start,
                end,
            )
            .group_by(BrochureDownloadDaily.edition)
            .order_by(
                func.coalesce(func.sum(BrochureDownloadDaily.download_count), 0).desc(),
                BrochureDownloadDaily.edition.asc(),
            )
        )
    ).all()
    by_edition = [
        BrochureEditionStat(
            edition=str(row.edition),
            label=edition_label(str(row.edition)),
            downloads=int(row.dl or 0),
            share=round((int(row.dl or 0) / total) * 100.0, 1) if total > 0 else 0.0,
        )
        for row in edition_rows
    ]

    trip_rows = (
        await db.execute(
            _apply_filters(
                select(
                    Trip.id,
                    Trip.title,
                    Trip.slug,
                    func.coalesce(func.sum(BrochureDownloadDaily.download_count), 0).label("dl"),
                ).join(Trip, Trip.id == BrochureDownloadDaily.trip_id),
                start,
                end,
            )
            .group_by(Trip.id, Trip.title, Trip.slug)
            .order_by(
                func.coalesce(func.sum(BrochureDownloadDaily.download_count), 0).desc(),
                Trip.title.asc(),
            )
            .limit(TOP_TRIPS_LIMIT)
        )
    ).all()
    by_trip = [
        BrochureTripStat(
            trip_id=row.id,
            title=str(row.title),
            slug=str(row.slug),
            downloads=int(row.dl or 0),
        )
        for row in trip_rows
    ]

    source_rows = (
        await db.execute(
            _apply_filters(
                select(
                    BrochureDownloadDaily.source,
                    func.coalesce(func.sum(BrochureDownloadDaily.download_count), 0).label("dl"),
                ),
                start,
                end,
            )
            .group_by(BrochureDownloadDaily.source)
            .order_by(
                func.coalesce(func.sum(BrochureDownloadDaily.download_count), 0).desc(),
                BrochureDownloadDaily.source.asc(),
            )
        )
    ).all()
    by_source = [
        BrochureSourceStat(source=str(row.source), downloads=int(row.dl or 0))
        for row in source_rows
    ]

    daily_rows = (
        await db.execute(
            _apply_filters(
                select(
                    BrochureDownloadDaily.day,
                    func.coalesce(func.sum(BrochureDownloadDaily.download_count), 0).label("dl"),
                ),
                start,
                end,
            ).group_by(BrochureDownloadDaily.day)
        )
    ).all()
    daily_map = {row.day: int(row.dl or 0) for row in daily_rows}
    daily: list[BrochureDailyStat] = []
    cur = start
    while cur <= end:
        daily.append(BrochureDailyStat(day=cur, downloads=daily_map.get(cur, 0)))
        cur += timedelta(days=1)

    return BrochureAnalyticsResponse(
        date_from=start,
        date_to=end,
        total=total,
        previous_total=previous_total,
        by_edition=by_edition,
        by_trip=by_trip,
        by_source=by_source,
        daily=daily,
        measurement=MEASUREMENT_NOTE,
    )
