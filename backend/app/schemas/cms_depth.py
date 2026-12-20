"""Pydantic schemas for content versions, pages, redirects, media library, and brochure presets."""

import re
import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import AwareDatetime, Field, field_validator, model_validator

from app.core.url_safety import is_relative_path, validate_link
from app.schemas.brochure import AdminBrochureRequest
from app.schemas.public import CamelModel

_HTML_TAG_RE = re.compile(r"<\s*/?\s*[a-zA-Z!][^>]*>")
_SLUG_PATTERN = r"^[a-z0-9-]+$"
_RESERVED_PREFIXES = ("/admin", "/api")

ContentVersionResource = Literal["SETTINGS", "TRIP"]
PageKind = Literal["LANDING", "ARTICLE"]
PageStatus = Literal["DRAFT", "PUBLISHED"]


def reject_html(value: str | None, *, field_label: str = "Text") -> str | None:
    """Block HTML tags in plain-text CMS fields while allowing prose like '< 3000m'."""
    if value is None:
        return None
    if _HTML_TAG_RE.search(value):
        raise ValueError(f"{field_label} must be plain text; HTML tags are not allowed.")
    return value


def _check_plain_text(value: object, *, field_label: str = "Text") -> object:
    if isinstance(value, str):
        return reject_html(value.strip(), field_label=field_label)
    return value


def normalize_site_path(value: str, *, field_label: str = "Path") -> str:
    """Validate and normalize a site-internal path (no external targets, no /admin or /api)."""
    path = value.strip()
    if not path or not is_relative_path(path):
        raise ValueError(f"{field_label} must be a site-internal path starting with '/'.")
    # Strip query/fragment? Redirects operate on clean paths only.
    if "?" in path or "#" in path:
        raise ValueError(f"{field_label} cannot include query parameters or fragments.")
    if len(path) > 1 and path.endswith("/"):
        path = path.rstrip("/")
    lower = path.lower()
    for prefix in _RESERVED_PREFIXES:
        if lower == prefix or lower.startswith(f"{prefix}/"):
            raise ValueError(f"{field_label} cannot target reserved prefix '{prefix}'.")
    return path


# ---------------------------------------------------------------------------
# Version history
# ---------------------------------------------------------------------------


class ContentVersionSummaryResponse(CamelModel):
    id: uuid.UUID
    resource_type: ContentVersionResource
    resource_id: str
    created_by: uuid.UUID | None = None
    created_by_name: str | None = None
    created_at: datetime
    label: str | None = None


class ContentVersionDetailResponse(ContentVersionSummaryResponse):
    snapshot: dict[str, Any]
    # What a restore would change right now, so staff are not surprised by an old itinerary.
    changed_fields: list[str] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Block-based content pages (LANDING / ARTICLE)
# ---------------------------------------------------------------------------


class HeadingBlock(CamelModel):
    type: Literal["heading"]
    level: Literal[2, 3, 4] = 2
    text: str = Field(min_length=1, max_length=200)

    @field_validator("text", mode="before")
    @classmethod
    def clean_text(cls, value: object) -> object:
        return _check_plain_text(value, field_label="Heading text")


class ParagraphBlock(CamelModel):
    type: Literal["paragraph"]
    text: str = Field(min_length=1, max_length=4000)

    @field_validator("text", mode="before")
    @classmethod
    def clean_text(cls, value: object) -> object:
        return _check_plain_text(value, field_label="Paragraph text")


class ListBlock(CamelModel):
    type: Literal["list"]
    ordered: bool = False
    items: list[str] = Field(min_length=1, max_length=50)

    @field_validator("items")
    @classmethod
    def clean_items(cls, items: list[str]) -> list[str]:
        cleaned: list[str] = []
        for item in items:
            text = reject_html(item.strip(), field_label="List item") or ""
            if not text:
                raise ValueError("List items cannot be blank.")
            if len(text) > 500:
                raise ValueError("List items must be 500 characters or fewer.")
            cleaned.append(text)
        return cleaned


class ImageBlock(CamelModel):
    type: Literal["image"]
    url: str = Field(min_length=1, max_length=500)
    alt: str = Field(min_length=1, max_length=300)
    caption: str | None = Field(default=None, max_length=300)

    @field_validator("url")
    @classmethod
    def check_url(cls, value: str) -> str:
        checked = validate_link(value, allow_relative=True, field_label="Image URL")
        if not checked:
            raise ValueError("Image URL is required.")
        return checked

    @field_validator("alt", "caption", mode="before")
    @classmethod
    def clean_text(cls, value: object) -> object:
        return _check_plain_text(value, field_label="Image text")


class QuoteBlock(CamelModel):
    type: Literal["quote"]
    text: str = Field(min_length=1, max_length=1000)
    author: str | None = Field(default=None, max_length=120)

    @field_validator("text", "author", mode="before")
    @classmethod
    def clean_text(cls, value: object) -> object:
        return _check_plain_text(value, field_label="Quote text")


class TripCardsBlock(CamelModel):
    type: Literal["trip_cards"]
    heading: str | None = Field(default=None, max_length=160)
    trip_slugs: list[str] = Field(min_length=1, max_length=12)

    @field_validator("heading", mode="before")
    @classmethod
    def clean_heading(cls, value: object) -> object:
        return _check_plain_text(value, field_label="Heading")

    @field_validator("trip_slugs")
    @classmethod
    def clean_slugs(cls, slugs: list[str]) -> list[str]:
        pattern = re.compile(_SLUG_PATTERN)
        out: list[str] = []
        for raw in slugs:
            slug = raw.strip().lower()
            if not pattern.match(slug):
                raise ValueError(f"Invalid trip slug '{raw}'.")
            if slug not in out:
                out.append(slug)
        return out


class CtaBlock(CamelModel):
    type: Literal["cta"]
    label: str = Field(min_length=1, max_length=80)
    href: str = Field(min_length=1, max_length=500)
    heading: str | None = Field(default=None, max_length=160)
    body: str | None = Field(default=None, max_length=500)

    @field_validator("label", "heading", "body", mode="before")
    @classmethod
    def clean_text(cls, value: object) -> object:
        return _check_plain_text(value, field_label="CTA text")

    @field_validator("href")
    @classmethod
    def check_href(cls, value: str) -> str:
        checked = validate_link(value, allow_relative=True, field_label="CTA link")
        if not checked:
            raise ValueError("CTA link is required.")
        return checked


PageBlock = Annotated[
    HeadingBlock | ParagraphBlock | ListBlock | ImageBlock | QuoteBlock | TripCardsBlock | CtaBlock,
    Field(discriminator="type"),
]


class AdminContentPageCreateRequest(CamelModel):
    kind: PageKind
    slug: str = Field(min_length=2, max_length=120, pattern=_SLUG_PATTERN)
    title: str = Field(min_length=2, max_length=200)
    excerpt: str | None = Field(default=None, max_length=500)
    cover_image_url: str | None = Field(default=None, max_length=500)
    cover_image_alt: str | None = Field(default=None, max_length=300)
    blocks: list[PageBlock] = Field(default_factory=list, max_length=100)
    seo_title: str | None = Field(default=None, max_length=70)
    seo_description: str | None = Field(default=None, max_length=170)
    seo_image_url: str | None = Field(default=None, max_length=500)
    seo_noindex: bool = False
    status: PageStatus = "DRAFT"
    publish_at: AwareDatetime | None = None

    @field_validator(
        "title", "excerpt", "cover_image_alt", "seo_title", "seo_description", mode="before"
    )
    @classmethod
    def clean_plain(cls, value: object) -> object:
        return _check_plain_text(value, field_label="Page text")

    @field_validator("cover_image_url", "seo_image_url")
    @classmethod
    def check_images(cls, value: str | None) -> str | None:
        return validate_link(value, allow_relative=True, field_label="Image URL") or None


class AdminContentPageUpdateRequest(CamelModel):
    slug: str | None = Field(default=None, min_length=2, max_length=120, pattern=_SLUG_PATTERN)
    title: str | None = Field(default=None, min_length=2, max_length=200)
    excerpt: str | None = Field(default=None, max_length=500)
    cover_image_url: str | None = Field(default=None, max_length=500)
    cover_image_alt: str | None = Field(default=None, max_length=300)
    blocks: list[PageBlock] | None = Field(default=None, max_length=100)
    seo_title: str | None = Field(default=None, max_length=70)
    seo_description: str | None = Field(default=None, max_length=170)
    seo_image_url: str | None = Field(default=None, max_length=500)
    seo_noindex: bool | None = None
    status: PageStatus | None = None
    publish_at: AwareDatetime | None = None

    @field_validator(
        "title", "excerpt", "cover_image_alt", "seo_title", "seo_description", mode="before"
    )
    @classmethod
    def clean_plain(cls, value: object) -> object:
        return _check_plain_text(value, field_label="Page text")

    @field_validator("cover_image_url", "seo_image_url")
    @classmethod
    def check_images(cls, value: str | None) -> str | None:
        return validate_link(value, allow_relative=True, field_label="Image URL") or None

    @model_validator(mode="after")
    def reject_not_null(self) -> "AdminContentPageUpdateRequest":
        for field in ("slug", "title", "blocks", "seo_noindex", "status"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null.")
        return self


class AdminContentPageResponse(CamelModel):
    id: uuid.UUID
    kind: PageKind
    slug: str
    title: str
    excerpt: str | None = None
    cover_image_url: str | None = None
    cover_image_alt: str | None = None
    blocks: list[dict[str, Any]]
    seo_title: str | None = None
    seo_description: str | None = None
    seo_image_url: str | None = None
    seo_noindex: bool
    status: PageStatus
    publish_at: datetime | None = None
    author_admin_id: uuid.UUID | None = None
    created_at: datetime
    updated_at: datetime


class PublicContentPageSummary(CamelModel):
    kind: PageKind
    slug: str
    title: str
    excerpt: str | None = None
    cover_image_url: str | None = None
    cover_image_alt: str | None = None
    publish_at: datetime | None = None
    updated_at: datetime


class PublicContentPageDetail(PublicContentPageSummary):
    blocks: list[dict[str, Any]]
    seo_title: str | None = None
    seo_description: str | None = None
    seo_image_url: str | None = None
    seo_noindex: bool


# ---------------------------------------------------------------------------
# Redirects
# ---------------------------------------------------------------------------


class AdminRedirectCreateRequest(CamelModel):
    from_path: str = Field(min_length=1, max_length=300)
    to_path: str = Field(min_length=1, max_length=300)
    permanent: bool = True

    @field_validator("from_path")
    @classmethod
    def check_from(cls, value: str) -> str:
        return normalize_site_path(value, field_label="fromPath")

    @field_validator("to_path")
    @classmethod
    def check_to(cls, value: str) -> str:
        return normalize_site_path(value, field_label="toPath")

    @model_validator(mode="after")
    def no_self_loop(self) -> "AdminRedirectCreateRequest":
        if self.from_path == self.to_path:
            raise ValueError("A redirect cannot point to itself.")
        return self


class AdminRedirectUpdateRequest(CamelModel):
    from_path: str | None = Field(default=None, min_length=1, max_length=300)
    to_path: str | None = Field(default=None, min_length=1, max_length=300)
    permanent: bool | None = None

    @field_validator("from_path")
    @classmethod
    def check_from(cls, value: str | None) -> str | None:
        return normalize_site_path(value, field_label="fromPath") if value is not None else None

    @field_validator("to_path")
    @classmethod
    def check_to(cls, value: str | None) -> str | None:
        return normalize_site_path(value, field_label="toPath") if value is not None else None

    @model_validator(mode="after")
    def reject_not_null(self) -> "AdminRedirectUpdateRequest":
        for field in ("from_path", "to_path", "permanent"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null.")
        return self


class RedirectResponse(CamelModel):
    id: uuid.UUID
    from_path: str
    to_path: str
    permanent: bool
    created_by: uuid.UUID | None = None
    created_at: datetime


class PublicRedirectResolveResponse(CamelModel):
    from_path: str
    to_path: str
    permanent: bool


# ---------------------------------------------------------------------------
# Media library
# ---------------------------------------------------------------------------


class MediaAssetUpdateRequest(CamelModel):
    alt_text: str | None = Field(default=None, max_length=300)
    tags: list[str] | None = Field(default=None, max_length=20)
    # Send both, or null for both to go back to the centre.
    focal_x: float | None = Field(default=None, ge=0, le=1)
    focal_y: float | None = Field(default=None, ge=0, le=1)

    @model_validator(mode="after")
    def validate_focal_pair(self) -> "MediaAssetUpdateRequest":
        sent = {"focal_x", "focal_y"} & self.model_fields_set
        if len(sent) == 1 or (self.focal_x is None) != (self.focal_y is None):
            raise ValueError("Send focalX and focalY together.")
        return self

    @field_validator("alt_text", mode="before")
    @classmethod
    def clean_alt(cls, value: object) -> object:
        return _check_plain_text(value, field_label="Alt text")

    @field_validator("tags")
    @classmethod
    def clean_tags(cls, tags: list[str] | None) -> list[str] | None:
        if tags is None:
            return None
        cleaned: list[str] = []
        seen: set[str] = set()
        for raw in tags:
            tag = " ".join(raw.split()).lower()
            if not tag:
                continue
            if len(tag) > 40:
                raise ValueError("Tags must be 40 characters or fewer.")
            if tag not in seen:
                seen.add(tag)
                cleaned.append(tag)
        return cleaned

    @model_validator(mode="after")
    def reject_not_null(self) -> "MediaAssetUpdateRequest":
        for field in ("alt_text", "tags"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null.")
        return self


class MediaAssetResponse(CamelModel):
    id: uuid.UUID
    object_key: str
    url: str
    content_type: str
    size: int
    width: int | None = None
    height: int | None = None
    focal_x: float | None = None
    focal_y: float | None = None
    alt_text: str
    tags: list[str]
    uploaded_by: uuid.UUID | None = None
    created_at: datetime


class MediaUsageItem(CamelModel):
    resource_type: str
    resource_id: str
    label: str
    field: str


class MediaUsageResponse(CamelModel):
    asset_id: uuid.UUID
    url: str
    usages: list[MediaUsageItem]


# ---------------------------------------------------------------------------
# Brochure presets
# ---------------------------------------------------------------------------


class BrochurePresetCreateRequest(CamelModel):
    name: str = Field(min_length=2, max_length=80)
    config: AdminBrochureRequest

    @field_validator("name", mode="before")
    @classmethod
    def clean_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class BrochurePresetUpdateRequest(CamelModel):
    name: str | None = Field(default=None, min_length=2, max_length=80)
    config: AdminBrochureRequest | None = None

    @field_validator("name", mode="before")
    @classmethod
    def clean_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def reject_not_null(self) -> "BrochurePresetUpdateRequest":
        for field in ("name", "config"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null.")
        return self


class BrochurePresetResponse(CamelModel):
    id: uuid.UUID
    name: str
    config: dict[str, Any]
    created_by: uuid.UUID | None = None
    created_at: datetime
    updated_at: datetime
