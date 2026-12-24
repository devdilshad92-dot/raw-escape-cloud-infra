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
import logging
import threading
import time
from collections import OrderedDict
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal
from urllib.parse import unquote, urlsplit

import segno
from jinja2 import Environment, FileSystemLoader, StrictUndefined
from markupsafe import Markup

from app.schemas.brochure import BrochureExportProfile
from app.services.brochure.context import BrochureImages
from app.services.brochure.design import SIGNATURE_DESIGN
from app.services.brochure.icons import PLANE_PATH, icon
from app.services.brochure.image_fetch import fetch_images
from app.services.brochure.photos import PhotoSrc, photo_position
from app.services.brochure.signature import build_signature_plan

logger = logging.getLogger(__name__)

PACKAGE_DIR = Path(__file__).resolve().parent
TEMPLATES_DIR = PACKAGE_DIR / "templates"
ASSETS_DIR = PACKAGE_DIR / "assets"
FONTS_DIR = ASSETS_DIR / "fonts"

PDF_CACHE_MAX_ENTRIES = 32
# Layout attempts for a document whose last page is nearly empty: closer sections first, then the
# terms moved as a whole so the last page is well filled.
FIT_NORMAL, FIT_TIGHT, FIT_GROUPED = (
    f'data-fit="{name}"' for name in ("normal", "tight", "grouped")
)
MIN_LAST_PAGE_FILL = 0.25
PDF_EXPORT_PROFILES: dict[BrochureExportProfile, dict[str, int | bool]] = {
    "whatsapp": {"dpi": 110, "jpeg_quality": 72, "optimize_images": True},
    "standard": {"dpi": 170, "jpeg_quality": 85, "optimize_images": True},
    "print": {"dpi": 300, "jpeg_quality": 95, "optimize_images": False},
}
READINESS_CACHE_TTL_SECONDS = 600.0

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
    # Not named in any stylesheet: picked up for letters the design fonts do not have.
    ("Noto Sans Malayalam", "NotoSansMalayalam-Regular.ttf", "400", "100%"),
    ("Noto Sans Malayalam", "NotoSansMalayalam-Bold.ttf", "700", "100%"),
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


def _embedded(src: str | None, fetched: dict[str, str | None]) -> str | None:
    """The prefetched copy of an image, keeping its focal point and caption."""
    data = fetched.get(src) if src else None
    if data is None:
        return None
    return src.with_source(data) if isinstance(src, PhotoSrc) else data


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
            cover=_embedded(images.cover, fetched),
            logo=_embedded(images.logo, fetched),
            client_logo=_embedded(images.client_logo, fetched),
            gallery=[d for d in (_embedded(u, fetched) for u in images.gallery) if d],
            stays=[_embedded(u, fetched) for u in images.stays],
        )
    else:
        resolved = images

    template_key = context["template"]
    plan = None
    if context.get("is_signature", False):
        template, base_css = "signature/base.html.j2", "signature/signature.css"
        accent = context["accent"] if context["accent"] != context["style"].accent else None
        template_css = SIGNATURE_DESIGN.css(accent=accent)
        plan = build_signature_plan(context, resolved)
    else:
        is_magazine = context.get("is_magazine", False)
        template = "magazine.html.j2" if is_magazine else "brochure.html.j2"
        base_css = "magazine.css" if is_magazine else "base.css"
        template_css = _read_css(f"{template_key}.css")
    if context.get("quotation"):
        template_css += _read_css("quotation.css")
    if images.client_logo or context["audience_label"] or context["price"]["tiers"]:
        template_css += _read_css("group.css")
    show_qr = bool(context["show"]["booking_qr"] and context["booking_url"])
    return (
        _jinja_env()
        .get_template(template)
        .render(
            **context,
            images=resolved,
            plan=plan,
            palette=SIGNATURE_DESIGN.palette,
            photo_position=photo_position,
            icon=icon,
            plane_path=PLANE_PATH,
            qr_svg=booking_qr_data_uri(context["booking_url"]) if show_qr else None,
            font_faces_css=Markup(font_faces_css(inline=not for_pdf)),
            base_css=Markup(_read_css(base_css)),
            template_css=Markup(template_css),
        )
    )


def render_handbook_html(context: dict[str, Any], images: BrochureImages) -> str:
    """The travel handbook: Signature styling, no prices. `context["handbook"]` holds the trip."""
    fetched = fetch_images(images.all_urls())
    resolved = BrochureImages(
        cover=_embedded(images.cover, fetched),
        logo=_embedded(images.logo, fetched),
        gallery=[],
        stays=[_embedded(u, fetched) for u in images.stays],
    )
    return (
        _jinja_env()
        .get_template("signature/handbook.html.j2")
        .render(
            **context,
            images=resolved,
            plan=build_signature_plan(context, resolved),
            palette=SIGNATURE_DESIGN.palette,
            photo_position=photo_position,
            font_faces_css=Markup(font_faces_css(inline=False)),
            base_css=Markup(_read_css("signature/signature.css")),
            template_css=Markup(SIGNATURE_DESIGN.css(accent=None)),
        )
    )


def render_quotation_html(quotation: dict[str, Any]) -> str:
    """The plain quotation sheet, without photos."""
    return (
        _jinja_env()
        .get_template("quotation.html.j2")
        .render(
            quotation=quotation,
            font_faces_css=Markup(font_faces_css(inline=False)),
            quotation_css=Markup(_read_css("quotation.css")),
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


def _page_bottom(box: Any) -> float:
    """Lowest printed text or image inside a laid-out box, in CSS pixels."""
    bottom = 0.0
    for child in getattr(box, "children", None) or ():
        element = getattr(child, "element", None)
        if type(child).__name__ == "MarginBox" or (
            # These repeat on every page, so they say nothing about how full one is.
            element is not None
            and not {"watermark", "qo-mark"}.isdisjoint((element.get("class") or "").split())
        ):
            continue
        if type(child).__name__ == "TextBox" or "Replaced" in type(child).__name__:
            bottom = max(bottom, child.position_y + child.height)
        bottom = max(bottom, _page_bottom(child))
    return bottom


def _last_flow_page_fill(document: Any) -> float:
    """How much of the last text page is used, from 0 to 1. Cover pages do not count."""
    for page in reversed(document.pages):
        box = page._page_box  # noqa: SLF001 - WeasyPrint has no public way to read the layout
        if box.page_type.name == "flow":
            return (_page_bottom(box) - box.margin_top) / box.height
    return 1.0


def layout_pdf(html: str, opts: dict[str, int | bool]) -> Any:
    """Lay out the pages; a nearly empty last page gets up to two more tries."""
    from weasyprint import HTML

    def render(markup: str) -> Any:
        return HTML(
            string=markup,
            base_url=ASSETS_DIR.as_uri() + "/",
            url_fetcher=_restricted_url_fetcher(),
        ).render(**opts)

    document = render(html)
    if FIT_NORMAL in html and _last_flow_page_fill(document) < MIN_LAST_PAGE_FILL:
        tighter = render(html.replace(FIT_NORMAL, FIT_TIGHT, 1))
        if len(tighter.pages) < len(document.pages):
            return tighter
        grouped = render(html.replace(FIT_NORMAL, FIT_GROUPED, 1))
        if (
            len(grouped.pages) <= len(document.pages)
            and _last_flow_page_fill(grouped) >= MIN_LAST_PAGE_FILL
        ):
            return grouped
    return document


def cached_pdf(html: str, profile: BrochureExportProfile = "standard") -> bytes | None:
    return pdf_cache.get(pdf_cache_key(html, profile))


def pdf_cache_key(html: str, profile: BrochureExportProfile) -> str:
    return hashlib.sha256(f"{profile}\0{html}".encode()).hexdigest()


def html_to_pdf(html: str, profile: BrochureExportProfile = "standard") -> bytes:
    """Convert brochure HTML to PDF bytes (CPU-bound; call from a worker thread)."""
    opts = PDF_EXPORT_PROFILES[profile]
    key = pdf_cache_key(html, profile)
    cached = pdf_cache.get(key)
    if cached is not None:
        return cached

    pdf = layout_pdf(html, opts).write_pdf(**opts)
    assert pdf is not None
    pdf_cache.set(key, pdf)
    return pdf


PdfRendererStatus = Literal["ok", "fonts_missing", "libraries_missing", "render_failed"]

_readiness_lock = threading.Lock()
_readiness_state: tuple[float, PdfRendererStatus] | None = None


def clear_readiness_cache() -> None:
    """Reset the cached PDF renderer status."""
    global _readiness_state
    with _readiness_lock:
        _readiness_state = None


def _probe_pdf_renderer() -> PdfRendererStatus:
    if any(not (FONTS_DIR / face[1]).is_file() for face in _FONT_FACES):
        return "fonts_missing"
    # WeasyPrint loads Pango and friends on import and raises OSError when they are absent.
    try:
        from weasyprint import HTML
    except (ImportError, OSError) as exc:
        logger.warning("pdf_renderer_import_failed", extra={"error": type(exc).__name__})
        return "libraries_missing"
    try:
        pdf = HTML(
            string="<!DOCTYPE html><html><body><p>ok</p></body></html>",
            base_url=ASSETS_DIR.as_uri() + "/",
            url_fetcher=_restricted_url_fetcher(),
        ).write_pdf()
    except Exception as exc:  # noqa: BLE001 - a health probe must report, never raise
        logger.warning("pdf_renderer_probe_failed", extra={"error": type(exc).__name__})
        return "render_failed"
    return "ok" if pdf and pdf.startswith(b"%PDF-") else "render_failed"


def pdf_renderer_status() -> PdfRendererStatus:
    """Check fonts, native libraries and a one-line render; cached 10 minutes per process."""
    global _readiness_state
    # Held while probing so simultaneous requests share one render.
    with _readiness_lock:
        now = time.monotonic()
        if _readiness_state is None or now - _readiness_state[0] >= READINESS_CACHE_TTL_SECONDS:
            _readiness_state = (now, _probe_pdf_renderer())
        return _readiness_state[1]
