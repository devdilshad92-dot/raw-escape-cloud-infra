"""Photo focal points and print-resolution maths shared by every brochure template (no I/O)."""

from dataclasses import dataclass

from app.schemas.brochure import ImageQualityRating

MM_PER_INCH = 25.4
CENTRE = "50% 50%"


@dataclass(frozen=True)
class PhotoDetail:
    """What the media library knows about one photo."""

    width: int | None = None
    height: int | None = None
    focal_x: float | None = None
    focal_y: float | None = None


class PhotoSrc(str):
    """An image source that remembers its crop position, caption and original address.

    It stays a plain string everywhere else, so templates can keep writing `{{ src }}`.
    """

    position: str
    caption: str
    url: str

    def __new__(
        cls,
        value: str,
        *,
        position: str = CENTRE,
        caption: str = "",
        url: str | None = None,
    ) -> "PhotoSrc":
        photo = super().__new__(cls, value)
        photo.position = position
        photo.caption = caption
        photo.url = url or value
        return photo

    def with_source(self, value: str) -> "PhotoSrc":
        """The same photo read from another place, such as an embedded copy."""
        return PhotoSrc(value, position=self.position, caption=self.caption, url=self.url)


def object_position(x: float | None, y: float | None) -> str:
    """CSS `object-position` for a focal point; the centre when none is set."""
    if x is None or y is None:
        return CENTRE
    return f"{round(min(max(x, 0.0), 1.0) * 100, 1):g}% {round(min(max(y, 0.0), 1.0) * 100, 1):g}%"


def photo_position(src: object) -> str:
    return getattr(src, "position", CENTRE)


def effective_dpi(width_px: int, height_px: int, box_width_mm: float, box_height_mm: float) -> int:
    """Real pixels per printed inch after the photo is cropped to cover its box.

    The side that limits the crop decides, so a wide photo on a tall page is judged by height.
    """
    return int(
        min(width_px / (box_width_mm / MM_PER_INCH), height_px / (box_height_mm / MM_PER_INCH))
    )


def rate_dpi(dpi: int) -> ImageQualityRating:
    if dpi >= 250:
        return "excellent"
    if dpi >= 180:
        return "good"
    if dpi >= 140:
        return "acceptable"
    if dpi >= 100:
        return "limited"
    return "low"
