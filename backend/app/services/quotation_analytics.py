"""How sent quotations do: opened, downloaded, questioned, accepted.

Counts quotations, not visits, and only those first sent inside the period, so every later step is
a share of the same group. Quotations sent before copies were kept cannot be counted.
"""

from datetime import UTC, datetime, timedelta
from statistics import median

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Quotation,
    QuotationEvent,
    QuotationEventKind,
    QuotationStatus,
    QuotationVersion,
)
from app.schemas.quotations import QuotationAnalyticsResponse


def _utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _median_hours(gaps: list[timedelta]) -> float | None:
    hours = [gap.total_seconds() / 3600 for gap in gaps if gap.total_seconds() >= 0]
    return round(median(hours), 1) if hours else None


async def quotation_analytics(db: AsyncSession, *, days: int) -> QuotationAnalyticsResponse:
    since = datetime.now(UTC) - timedelta(days=days)
    first_sent = (
        select(
            QuotationVersion.quotation_id.label("quotation_id"),
            func.min(QuotationVersion.issued_at).label("sent_at"),
        )
        .group_by(QuotationVersion.quotation_id)
        .having(func.min(QuotationVersion.issued_at) >= since)
        .subquery()
    )
    quotations = (
        await db.execute(
            select(
                Quotation.id,
                Quotation.status,
                Quotation.total_inr,
                Quotation.accepted_at,
                first_sent.c.sent_at,
            ).join(first_sent, first_sent.c.quotation_id == Quotation.id)
        )
    ).all()
    sent_at = {row.id: _utc(row.sent_at) for row in quotations}

    events = (
        await db.execute(
            select(
                QuotationEvent.quotation_id,
                QuotationEvent.kind,
                func.min(QuotationEvent.created_at).label("first_at"),
            )
            .join(first_sent, first_sent.c.quotation_id == QuotationEvent.quotation_id)
            .group_by(QuotationEvent.quotation_id, QuotationEvent.kind)
        )
    ).all()
    by_kind: dict[str, dict] = {}
    for row in events:
        by_kind.setdefault(row.kind, {})[row.quotation_id] = _utc(row.first_at)
    opened = by_kind.get(QuotationEventKind.OPENED.value, {})

    accepted = [row for row in quotations if row.status == QuotationStatus.ACCEPTED.value]
    return QuotationAnalyticsResponse(
        days=days,
        sent=len(quotations),
        opened=len(opened),
        downloaded=len(by_kind.get(QuotationEventKind.PDF_DOWNLOADED.value, {})),
        changes_requested=len(by_kind.get(QuotationEventKind.CHANGES_REQUESTED.value, {})),
        accepted=len(accepted),
        accepted_online=len(by_kind.get(QuotationEventKind.ACCEPTED.value, {})),
        declined=sum(row.status == QuotationStatus.DECLINED.value for row in quotations),
        accepted_total_inr=sum(row.total_inr for row in accepted),
        median_hours_to_open=_median_hours([at - sent_at[qid] for qid, at in opened.items()]),
        median_hours_to_accept=_median_hours(
            [_utc(row.accepted_at) - sent_at[row.id] for row in accepted if row.accepted_at]
        ),
    )
