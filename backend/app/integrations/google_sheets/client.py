"""Push lead rows to a Google Apps Script web app that appends them to a Sheet."""

import logging
from typing import Any

import httpx

logger = logging.getLogger(__name__)

TIMEOUT_SECONDS = 8.0


async def post_lead_row(webhook_url: str, row: dict[str, Any]) -> bool:
    """POST one lead as JSON; True when Apps Script accepted it.

    Apps Script runs `doPost` on the POST itself and then answers 302 to a result page, so a
    redirect counts as accepted. Redirects are not followed, which also keeps the request on
    the admin-approved script.google.com host.
    """
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS, follow_redirects=False) as client:
            response = await client.post(webhook_url, json=row)
    except httpx.HTTPError:
        logger.warning("Google Sheets lead push failed", exc_info=True)
        return False
    if response.is_success or response.status_code in {301, 302, 303}:
        return True
    logger.warning("Google Sheets lead push rejected with HTTP %s", response.status_code)
    return False
