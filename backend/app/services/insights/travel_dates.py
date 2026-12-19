"""Small date helpers shared by the insight calculations."""

from datetime import UTC, date, datetime

from app.core.clock import BUSINESS_TZ


def ist_day(value: datetime) -> date:
    return (value if value.tzinfo else value.replace(tzinfo=UTC)).astimezone(BUSINESS_TZ).date()


def month_start(day: date, shift: int) -> date:
    year, month0 = divmod(day.year * 12 + day.month - 1 + shift, 12)
    return date(year, month0 + 1, 1)
