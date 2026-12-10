"""Business-calendar helpers. Raw Escape operates in India, so "today" is IST."""

from datetime import date, datetime
from zoneinfo import ZoneInfo

BUSINESS_TZ = ZoneInfo("Asia/Kolkata")


def today_ist() -> date:
    """Return the current calendar date in India Standard Time."""
    return datetime.now(BUSINESS_TZ).date()
