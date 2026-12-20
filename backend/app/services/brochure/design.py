"""Validated design tokens for the Signature brochure.

The colours, type sizes and spacing live here once. The stylesheet only reads the generated CSS
variables, and a pair of colours that is too faint to read fails when the module loads.
"""

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, model_validator

HexColour = Annotated[str, Field(pattern=r"^#[0-9A-F]{6}$")]
MIN_TEXT_CONTRAST = 4.5


def _luminance(colour: str) -> float:
    channels = [int(colour[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    linear = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels]
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]


def contrast_ratio(a: str, b: str) -> float:
    """WCAG contrast ratio between two hex colours."""
    light, dark = sorted((_luminance(a), _luminance(b)), reverse=True)
    return (light + 0.05) / (dark + 0.05)


class Palette(BaseModel):
    model_config = ConfigDict(frozen=True)

    forest: HexColour = "#163C35"
    deep_forest: HexColour = "#102E29"
    ivory: HexColour = "#F8F5EE"
    paper: HexColour = "#FFFEFA"
    # Rules and ornaments only: too light to carry small text on ivory.
    champagne: HexColour = "#C4A36B"
    charcoal: HexColour = "#202724"
    sage: HexColour = "#DCE5DD"
    stone: HexColour = "#626B66"
    divider: HexColour = "#DCDDD5"

    @model_validator(mode="after")
    def validate_contrast(self) -> "Palette":
        for text, background in (
            ("charcoal", "ivory"),
            ("charcoal", "paper"),
            ("charcoal", "sage"),
            ("stone", "ivory"),
            ("stone", "paper"),
            ("forest", "ivory"),
            ("forest", "sage"),
            ("ivory", "forest"),
            ("ivory", "deep_forest"),
            ("champagne", "deep_forest"),
        ):
            ratio = contrast_ratio(getattr(self, text), getattr(self, background))
            if ratio < MIN_TEXT_CONTRAST:
                raise ValueError(f"{text} on {background} has only {ratio:.1f}:1 contrast.")
        return self


class TypeScale(BaseModel):
    """Sizes in points, limited to the ranges agreed for the design."""

    model_config = ConfigDict(frozen=True)

    heading: float = Field(default=34, ge=30, le=42)
    section: float = Field(default=18, ge=17, le=24)
    day_editorial: float = Field(default=23, ge=19, le=27)
    day_compact: float = Field(default=19, ge=19, le=27)
    body_editorial: float = Field(default=11, ge=10.5, le=11.5)
    body_compact: float = Field(default=10.5, ge=10.5, le=11.5)
    meta: float = Field(default=9, ge=8.5, le=10)
    folio: float = Field(default=8.5, ge=8, le=9)
    price: float = Field(default=40, ge=28, le=42)


class SignatureDesign(BaseModel):
    model_config = ConfigDict(frozen=True)

    palette: Palette = Field(default_factory=Palette)
    type: TypeScale = Field(default_factory=TypeScale)

    def css(self, *, accent: str | None = None) -> str:
        """`:root` variables. `accent` recolours the decorative rules only."""
        values = {
            **{f"--{name.replace('_', '-')}": v for name, v in self.palette.model_dump().items()},
            **{
                f"--size-{name.replace('_', '-')}": f"{v:g}pt"
                for name, v in self.type.model_dump().items()
            },
        }
        if accent:
            values["--champagne"] = accent
        return ":root { " + " ".join(f"{k}: {v};" for k, v in values.items()) + " }"


SIGNATURE_DESIGN = SignatureDesign()


def cover_title_size(title: str, *, line_width_mm: float) -> int:
    """Cover title size in points: 48 to 76, smaller only when a title could not fit at 48."""
    longest_word = max((len(word) for word in title.split()), default=1)
    length = len(title)
    size = 76 if length <= 14 else 66 if length <= 24 else 56 if length <= 40 else 48
    if length > 120:
        size = 28
    elif length > 80:
        size = 36
    # Fraunces averages about 0.58 em per letter at display sizes.
    widest = line_width_mm / 25.4 * 72 / (longest_word * 0.58)
    return int(min(size, max(widest, 24)))


def cover_title_lines(title: str, size_pt: int, *, line_width_mm: float) -> int:
    """Rough number of lines a cover title needs, used to make room for it."""
    per_line = max(line_width_mm / 25.4 * 72 / (size_pt * 0.52), 1)
    lines, used = 1, 0
    for word in title.split():
        if used and used + 1 + len(word) > per_line:
            lines, used = lines + 1, len(word)
        else:
            used += len(word) + (1 if used else 0)
    return lines
