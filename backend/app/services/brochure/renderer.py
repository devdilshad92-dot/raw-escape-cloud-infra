"""Render brochure HTML (Jinja2) and PDF (WeasyPrint) from a prepared template context.

Security model
--------------
* Jinja2 autoescaping is always on; only trusted, bundled CSS is marked safe.
* WeasyPrint never touches the network. Remote images are fetched beforehand by
  `image_fetch` (SSRF-safe) and embedded as `data:` URIs. Its URL fetcher only accepts
  `data:` URIs and `file:` URLs inside the bundled assets directory.
* The browser preview embeds fonts as `data:` URIs and keeps the original https image URLs;
  the preview route serves it with a restrictive Content-Security-Policy.
"""

import base64
import hashlib
import threading
from collections import OrderedDict
from functools import lru_cache
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

import segno
from jinja2 import Environment, FileSystemLoader, StrictUndefined
from markupsafe import Markup

from app.services.brochure.context import BrochureImages
from app.services.brochure.icons import PLANE_PATH, icon
from app.services.brochure.image_fetch import fetch_images

PACKAGE_DIR = Path(__file__).resolve().parent
TEMPLATES_DIR = PACKAGE_DIR / "templates"
ASSETS_DIR = PACKAGE_DIR / "assets"
FONTS_DIR = ASSETS_DIR / "fonts"

PDF_CACHE_MAX_ENTRIES = 32
PRINT_DPI = 300
PRINT_JPEG_QUALITY = 95

# (family, file, CSS weight range, CSS stretch range)
_FONT_FACES: tuple[tuple[str, str, str, str], ...] = (
    ("Cormorant Garamond", "CormorantGaramond-Variable.ttf", "300 700", "100%"),
    ("Instrument Sans", "InstrumentSans-Variable.ttf", "400 700", "75% 100%"),
    ("Mulish", "Mulish-Variable.ttf", "200 1000", "100%"),
    ("Fraunces", "Fraunces-Variable.ttf", "100 900", "100%"),
    ("Plus Jakarta Sans", "PlusJakartaSans-Variable.ttf", "200 800", "100%"),
    ("Anton", "Anton-Regular.ttf", "400", "100%"),
    ("Antonio", "Antonio-Variable.ttf", "100 700", "100%"),
    ("Sacramento", "Sacramento-Regular.ttf", "400", "100%"),
)


@lru_cache(maxsize=1)
def _jinja_env() -> Environment:
    return Environment(
        loader=FileSystemLoader(TEMPLATES_DIR),
        autoescape=True,
        undefined=StrictUndefined,
        trim_blocks=True,
        lstrip_blocks=True,
    )


@lru_cache(maxsize=16)
def _read_css(name: str) -> str:
    return (TEMPLATES_DIR / name).read_text(encoding="utf-8")


@lru_cache(maxsize=2)
def font_faces_css(*, inline: bool) -> str:
    """`@font-face` rules: `file:` URLs for WeasyPrint, base64 `data:` URIs for the browser."""
    rules = []
    for family, filename, weight, stretch in _FONT_FACES:
        path = FONTS_DIR / filename
        if inline:
            encoded = base64.b64encode(path.read_bytes()).decode("ascii")
            src = f"url(data:font/ttf;base64,{encoded}) format('truetype')"
        else:
            src = f"url('{path.as_uri()}') format('truetype')"
        rules.append(
            "@font-face {"
            f" font-family: '{family}'; src: {src};"
            f" font-weight: {weight}; font-stretch: {stretch}; font-style: normal; }}"
        )
    return "\n".join(rules)


def booking_qr_data_uri(url: str) -> str:
    """Return an SVG QR code (error correction M) for `url` as a `data:` URI."""
    qr = segno.make(url, error="m", micro=False)
    return qr.svg_data_uri(scale=4, border=2, dark="#111111", light="#FFFFFF")


def render_brochure_html(
    context: dict[str, Any],
    images: BrochureImages,
    *,
    for_pdf: bool,
) -> str:
    """Render the brochure document.

    For PDF output, remote images are replaced with prefetched `data:` URIs and any image that
    could not be fetched safely is dropped. For the browser preview, https URLs are kept.
    """
    if for_pdf:
        fetched = fetch_images(images.all_urls())
        resolved = BrochureImages(
            cover=fetched.get(images.cover) if images.cover else None,
            logo=fetched.get(images.logo) if images.logo else None,
            gallery=[d for d in (fetched.get(u) for u in images.gallery) if d],
        )
    else:
        resolved = images

    template_key = context["template"]
    is_magazine = context.get("is_magazine", False)
    show_qr = context["show"]["booking_qr"]
    return (
        _jinja_env()
        .get_template("magazine.html.j2" if is_magazine else "brochure.html.j2")
        .render(
            **context,
            images=resolved,
            icon=icon,
            plane_path=PLANE_PATH,
            qr_svg=booking_qr_data_uri(context["booking_url"]) if show_qr else None,
            font_faces_css=Markup(font_faces_css(inline=not for_pdf)),
            base_css=Markup(_read_css("magazine.css" if is_magazine else "base.css")),
            template_css=Markup(_read_css(f"{template_key}.css")),
        )
    )


def _restricted_url_fetcher():  # type: ignore[no-untyped-def]
    """Build a WeasyPrint fetcher limited to `data:` URIs and bundled asset files."""
    from weasyprint.urls import URLFetcher

    assets_root = ASSETS_DIR.resolve()

    class RestrictedURLFetcher(URLFetcher):
        def fetch(self, url, headers=None):  # type: ignore[no-untyped-def,override]
            scheme = url.split(":", 1)[0].lower()
            if scheme == "data":
                return super().fetch(url, headers)
            if scheme == "file":
                path = Path(unquote(urlsplit(url).path)).resolve()
                if path.is_relative_to(assets_root) and path.is_file():
                    return super().fetch(url, headers)
            raise ValueError("Brochure renderer refused a non-bundled resource.")

    return RestrictedURLFetcher(
        allowed_protocols={"data", "file"},
        allow_redirects=False,
        fail_on_errors=False,
    )


class _PdfCache:
    """Small in-process LRU keyed by the rendered HTML hash; identical input, identical PDF."""

    def __init__(self, max_entries: int) -> None:
        self._items: OrderedDict[str, bytes] = OrderedDict()
        self._lock = threading.Lock()
        self._max = max_entries

    def get(self, key: str) -> bytes | None:
        with self._lock:
            value = self._items.get(key)
            if value is not None:
                self._items.move_to_end(key)
            return value

    def set(self, key: str, value: bytes) -> None:
        with self._lock:
            self._items[key] = value
            self._items.move_to_end(key)
            while len(self._items) > self._max:
                self._items.popitem(last=False)

    def clear(self) -> None:
        with self._lock:
            self._items.clear()


pdf_cache = _PdfCache(PDF_CACHE_MAX_ENTRIES)


def html_to_pdf(html: str) -> bytes:
    """Convert brochure HTML to PDF bytes (CPU-bound; call from a worker thread)."""
    key = hashlib.sha256(html.encode("utf-8")).hexdigest()
    cached = pdf_cache.get(key)
    if cached is not None:
        return cached

    from weasyprint import HTML

    pdf = HTML(
        string=html,
        base_url=ASSETS_DIR.as_uri() + "/",
        url_fetcher=_restricted_url_fetcher(),
    ).write_pdf(dpi=PRINT_DPI, jpeg_quality=PRINT_JPEG_QUALITY, optimize_images=False)
    assert pdf is not None
    pdf_cache.set(key, pdf)
    return pdf
