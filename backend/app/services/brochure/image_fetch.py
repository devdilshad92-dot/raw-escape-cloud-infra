"""SSRF-safe image fetching for server-side brochure rendering.

Brochure images come from CMS fields and admin overrides, so the server must never be
tricked into requesting internal addresses (cloud metadata, databases, localhost). Images
are fetched here, not by WeasyPrint, with these rules:

* `https` only, default port, no credentials (enforced by `is_https_url`).
* Every resolved address must be globally routable; the connection is pinned to the checked
  IP so a second DNS answer cannot redirect it (DNS rebinding).
* Redirects are not followed.
* Only `image/*` responses up to `MAX_IMAGE_BYTES`, with a short timeout.

Fetched images are embedded as `data:` URIs. Failures return `None` and the brochure omits
the image instead of failing.
"""

import base64
import http.client
import ipaddress
import logging
import socket
import ssl
import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from app.core.url_safety import is_https_url

logger = logging.getLogger(__name__)

MAX_IMAGE_BYTES = 16 * 1024 * 1024
MIN_PRINT_WIDTH_PX = 1600
MIN_PRINT_QUALITY = 92
PRINT_QUALITY_TARGET = 95
FETCH_TIMEOUT_SECONDS = 5.0
CACHE_TTL_SECONDS = 600
CACHE_MAX_ENTRIES = 64
ALLOWED_IMAGE_TYPES = frozenset(
    {"image/jpeg", "image/png", "image/webp", "image/gif", "image/svg+xml"}
)

Resolver = Callable[[str, int], list[str]]


def _resolve(host: str, port: int) -> list[str]:
    infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    return sorted({str(info[4][0]) for info in infos})


def _is_public_address(address: str) -> bool:
    ip = ipaddress.ip_address(address)
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return ip.is_global and not ip.is_multicast


class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    """HTTPS connection to a pre-validated IP while verifying the certificate for `host`."""

    def __init__(self, host: str, pinned_ip: str, timeout: float) -> None:
        super().__init__(host, 443, timeout=timeout, context=ssl.create_default_context())
        self._pinned_ip = pinned_ip

    def connect(self) -> None:
        sock = socket.create_connection((self._pinned_ip, self.port), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)  # type: ignore[attr-defined]


class _ImageCache:
    def __init__(self) -> None:
        self._items: OrderedDict[str, tuple[float, str | None]] = OrderedDict()
        self._lock = threading.Lock()

    def get(self, url: str) -> tuple[bool, str | None]:
        with self._lock:
            entry = self._items.get(url)
            if entry is None or entry[0] < time.monotonic():
                self._items.pop(url, None)
                return False, None
            self._items.move_to_end(url)
            return True, entry[1]

    def set(self, url: str, value: str | None) -> None:
        with self._lock:
            self._items[url] = (time.monotonic() + CACHE_TTL_SECONDS, value)
            self._items.move_to_end(url)
            while len(self._items) > CACHE_MAX_ENTRIES:
                self._items.popitem(last=False)

    def clear(self) -> None:
        with self._lock:
            self._items.clear()


image_cache = _ImageCache()


def upgrade_image_url_for_print(url: str) -> str:
    """Bump CDN width/quality/dpr query params to print-grade minimums when present."""
    parts = urlsplit(url)
    if not parts.query:
        return url
    changed = False
    upgraded: list[tuple[str, str]] = []
    for key, val in parse_qsl(parts.query, keep_blank_values=True):
        lower = key.lower()
        if lower in ("w", "width") and val.isdigit() and int(val) < MIN_PRINT_WIDTH_PX:
            upgraded.append((key, str(MIN_PRINT_WIDTH_PX)))
            changed = True
        elif lower in ("q", "quality") and val.isdigit() and int(val) < MIN_PRINT_QUALITY:
            upgraded.append((key, str(PRINT_QUALITY_TARGET)))
            changed = True
        elif lower == "dpr" and val.isdigit() and int(val) < 2:
            upgraded.append((key, "2"))
            changed = True
        else:
            upgraded.append((key, val))
    if not changed:
        return url
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(upgraded), parts.fragment))


def fetch_image_as_data_uri(url: str, *, resolver: Resolver = _resolve) -> str | None:
    """Fetch a public https image and return it as a `data:` URI, or `None` if refused/failed."""
    if not is_https_url(url):
        return None
    parts = urlsplit(upgrade_image_url_for_print(url))
    host = parts.hostname
    if not host or parts.port not in (None, 443):
        return None

    hit, cached = image_cache.get(url)
    if hit:
        return cached

    result: str | None = None
    try:
        addresses = resolver(host, 443)
        if not addresses or not all(_is_public_address(a) for a in addresses):
            logger.warning("brochure_image_blocked", extra={"host": host})
        else:
            result = _download(host, addresses[0], parts)
    except (OSError, ValueError, http.client.HTTPException) as exc:
        logger.info(
            "brochure_image_fetch_failed", extra={"host": host, "error": type(exc).__name__}
        )

    image_cache.set(url, result)
    return result


def _download(host: str, pinned_ip: str, parts) -> str | None:  # type: ignore[no-untyped-def]
    path = parts.path or "/"
    if parts.query:
        path = f"{path}?{parts.query}"
    conn = _PinnedHTTPSConnection(host, pinned_ip, FETCH_TIMEOUT_SECONDS)
    try:
        conn.request(
            "GET", path, headers={"Accept": "image/*", "User-Agent": "RawEscapeBrochure/1.0"}
        )
        response = conn.getresponse()
        if response.status != 200:
            return None
        content_type = (response.getheader("Content-Type") or "").split(";")[0].strip().lower()
        if content_type not in ALLOWED_IMAGE_TYPES:
            return None
        declared = response.getheader("Content-Length")
        if declared and declared.isdigit() and int(declared) > MAX_IMAGE_BYTES:
            return None
        body = response.read(MAX_IMAGE_BYTES + 1)
        if len(body) > MAX_IMAGE_BYTES:
            return None
        return f"data:{content_type};base64,{base64.b64encode(body).decode('ascii')}"
    finally:
        conn.close()


def fetch_images(urls: list[str | None]) -> dict[str, str | None]:
    """Fetch several images concurrently; keys are the requested URLs."""
    unique = [u for u in dict.fromkeys(u for u in urls if u)]
    if not unique:
        return {}
    with ThreadPoolExecutor(max_workers=min(4, len(unique))) as pool:
        return dict(zip(unique, pool.map(fetch_image_as_data_uri, unique), strict=True))
