"""Allow-list validation for CMS-managed URLs rendered as links or images on the public site.

Anything not explicitly allowed is rejected, which blocks `javascript:`, `data:`, `vbscript:`,
protocol-relative (`//evil.com`, `/\\evil.com`), and malformed URLs.
"""

import re
from urllib.parse import urlsplit

_FORBIDDEN_CHARS = re.compile(r"[\s\x00-\x1f\x7f\\]")
_ANCHOR = re.compile(r"^#[A-Za-z0-9_\-:.]+$")


def is_https_url(value: str) -> bool:
    """True for `https://host/...` URLs with no whitespace, control chars, or credentials."""
    if not value or _FORBIDDEN_CHARS.search(value):
        return False
    try:
        parts = urlsplit(value)
    except ValueError:
        return False
    return (
        parts.scheme == "https"
        and bool(parts.hostname)
        and parts.username is None
        and parts.password is None
        and value.lower().startswith("https://")
    )


def is_relative_path(value: str) -> bool:
    """True for same-origin paths like `/destinations`, never `//host` or `/\\host`."""
    return (
        value.startswith("/") and not value.startswith("//") and not _FORBIDDEN_CHARS.search(value)
    )


def is_anchor(value: str) -> bool:
    """True for in-page fragments like `#upcoming-treks-heading`."""
    return bool(_ANCHOR.match(value))


def validate_link(
    value: str | None,
    *,
    allow_relative: bool = False,
    allow_anchor: bool = False,
    field_label: str = "URL",
) -> str | None:
    """Return the trimmed URL if allowed, `None`/empty unchanged, otherwise raise ValueError."""
    if value is None:
        return None
    trimmed = value.strip()
    if not trimmed:
        return trimmed

    if is_https_url(trimmed):
        return trimmed
    if allow_relative and is_relative_path(trimmed):
        return trimmed
    if allow_anchor and is_anchor(trimmed):
        return trimmed

    allowed = ["an https:// URL"]
    if allow_relative:
        allowed.append("a /relative path")
    if allow_anchor:
        allowed.append("a #anchor")
    options = allowed[0] if len(allowed) == 1 else f"{', '.join(allowed[:-1])} or {allowed[-1]}"
    raise ValueError(f"{field_label} must be {options}.")
