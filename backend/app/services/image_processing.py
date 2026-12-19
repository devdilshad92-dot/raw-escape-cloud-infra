"""Validate and normalise uploaded carousel photos (Pillow)."""

import io
from dataclasses import dataclass

from PIL import Image, ImageOps, UnidentifiedImageError

from app.core.exceptions import AppError

MAX_WIDTH_PX = 1920
# Refuse decompression bombs before decoding: 40 MP covers any phone camera.
MAX_SOURCE_PIXELS = 40_000_000
WEBP_QUALITY = 82

ALLOWED_CONTENT_TYPES = {"image/jpeg", "image/png", "image/webp", "image/avif"}
_PIL_FORMAT_FOR_TYPE = {
    "image/jpeg": "JPEG",
    "image/png": "PNG",
    "image/webp": "WEBP",
    "image/avif": "AVIF",
}


@dataclass(frozen=True)
class ProcessedImage:
    data: bytes
    width: int
    height: int


def sniff_image_type(head: bytes) -> str | None:
    """Content type from the file's magic bytes, or None if it is not an allowed image."""
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image/webp"
    if head[4:8] == b"ftyp" and head[8:12] in {b"avif", b"avis"}:
        return "image/avif"
    return None


def _invalid(message: str) -> AppError:
    return AppError(message, status_code=415, code="unsupported_media_type")


def to_small_png(data: bytes, declared_type: str | None, *, max_px: int) -> bytes:
    """The same checks as a photo, then a small PNG that keeps a transparent background."""
    checked = process_carousel_image(data, declared_type)
    with Image.open(io.BytesIO(checked.data)) as image:
        image.thumbnail((max_px, max_px), Image.Resampling.LANCZOS)
        out = io.BytesIO()
        image.save(out, format="PNG", optimize=True)
    return out.getvalue()


def process_carousel_image(data: bytes, declared_type: str | None) -> ProcessedImage:
    """Check the bytes really are the declared image type, then strip metadata, apply the
    EXIF orientation, shrink to at most 1920px wide and re-encode as WebP."""
    declared = (declared_type or "").split(";")[0].strip().lower()
    if declared not in ALLOWED_CONTENT_TYPES:
        raise _invalid("Upload a JPEG, PNG, WebP or AVIF photo.")
    sniffed = sniff_image_type(data[:16])
    if sniffed != declared:
        raise _invalid("The file content does not match its image type.")

    try:
        with Image.open(io.BytesIO(data)) as source:
            if source.format != _PIL_FORMAT_FOR_TYPE[declared]:
                raise _invalid("The file content does not match its image type.")
            if source.width * source.height > MAX_SOURCE_PIXELS:
                raise AppError(
                    "That photo is too large in pixels; export it at under 40 megapixels.",
                    status_code=413,
                    code="image_too_large",
                )
            image = ImageOps.exif_transpose(source)
            image.load()
    except AppError:
        raise
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError, ValueError) as exc:
        raise _invalid("The photo could not be read. Try exporting it again.") from exc

    has_alpha = image.mode in {"RGBA", "LA"} or (image.mode == "P" and "transparency" in image.info)
    image = image.convert("RGBA" if has_alpha else "RGB")
    if image.width > MAX_WIDTH_PX:
        height = max(1, round(image.height * MAX_WIDTH_PX / image.width))
        image = image.resize((MAX_WIDTH_PX, height), Image.Resampling.LANCZOS)

    out = io.BytesIO()
    # A fresh save without `exif=`/`icc_profile=` drops GPS and camera metadata.
    image.save(out, format="WEBP", quality=WEBP_QUALITY, method=6)
    return ProcessedImage(data=out.getvalue(), width=image.width, height=image.height)
