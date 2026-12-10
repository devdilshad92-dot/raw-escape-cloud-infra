"""Bundled line icons for the magazine brochure, drawn on a 24x24 stroke grid.

Values are trusted SVG child markup; the template wraps them in a sized `<svg>` that sets
`stroke="currentColor"`, so every icon takes the theme colour of its container.
"""

from markupsafe import Markup

_ICON_MARKUP: dict[str, str] = {
    "mountain": (
        '<path d="M2.5 20 9.5 7.5l3.6 6.2 2.4-3.7L21.5 20Z"/>'
        '<path d="m8 10.2 1.5 1.3 1.6-1.2"/>'
    ),
    "users": (
        '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.4 2.7-6 6-6s6 2.6 6 6"/>'
        '<circle cx="17.2" cy="9" r="2.4"/><path d="M16.4 14.2c2.6.3 4.6 2.6 4.6 5.8"/>'
    ),
    "calendar": (
        '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'
        '<path d="M8 14h2M14 14h2M8 17.5h2"/>'
    ),
    "bed": (
        '<path d="M3 18.5V6.5M3 14h18v4.5M21 14v-2.2a3 3 0 0 0-3-3h-6.5V14"/>'
        '<circle cx="7" cy="11" r="1.8"/>'
    ),
    "clock": '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>',
    "route": (
        '<circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="6" r="2.2"/>'
        '<path d="M8.2 18h6.3a3 3 0 0 0 0-6H9.5a3 3 0 0 1 0-6h6.3"/>'
    ),
    "sun": (
        '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2'
        'M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/>'
    ),
    "snowflake": (
        '<path d="M12 2.5v19M3.8 7.2l16.4 9.6M3.8 16.8l16.4-9.6"/>'
        '<path d="m9.5 4 2.5 2 2.5-2M9.5 20l2.5-2 2.5 2"/>'
    ),
    "compass": '<circle cx="12" cy="12" r="9"/><path d="m15.6 8.4-2.1 5.1-5.1 2.1 2.1-5.1Z"/>',
    "tent": '<path d="M2.5 20 12 4l9.5 16Z"/><path d="M12 4v16M9 20l3-5.5 3 5.5"/>',
    "camera": (
        '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="m8.2 7 1.6-3h4.4l1.6 3"/>'
        '<circle cx="12" cy="13.5" r="3.5"/>'
    ),
    "utensils": (
        '<path d="M7 3v18M4.8 3v5a2.2 2.2 0 0 0 4.4 0V3"/>'
        '<path d="M17.5 21V3c-2.2 0-3.5 2.3-3.5 5.5s1.2 4.5 3.5 4.5"/>'
    ),
    "flag": '<path d="M5 21V3.5"/><path d="M5 4h12l-2.6 4L17 12H5"/>',
    "plane": (
        '<path d="M21 12c0-.8-.7-1.4-1.5-1.4h-4.9L10 3H8l2.4 7.6H5.8L4.3 8.6H2.8l1 3.4-1 3.4h1.5'
        'l1.5-2h4.6L8 21h2l4.6-7.6h4.9c.8 0 1.5-.6 1.5-1.4Z"/>'
    ),
    "arrow": '<circle cx="12" cy="12" r="9.5"/><path d="M10.5 8l4 4-4 4"/>',
    "check": '<path d="m4.5 12.5 4.8 4.8L19.5 7"/>',
    "cross": '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    "phone": (
        '<path d="M5 3.5h3.3l1.6 4.2-2.1 1.4a11 11 0 0 0 5.1 5.1l1.4-2.1 4.2 1.6V17a2 2 0 0 1'
        '-2.2 2A15.5 15.5 0 0 1 3 5.7 2 2 0 0 1 5 3.5Z"/>'
    ),
    "mail": '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 6.5 8.5 6.5 8.5-6.5"/>',
    "globe": (
        '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/>'
        '<path d="M12 3c2.5 2.4 3.8 5.4 3.8 9s-1.3 6.6-3.8 9'
        'c-2.5-2.4-3.8-5.4-3.8-9S9.5 5.4 12 3Z"/>'
    ),
    "pin": (
        '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z"/>'
        '<circle cx="12" cy="10" r="2.3"/>'
    ),
}

# Solid aeroplane (filled, not stroked) for the flight path and itinerary timeline markers.
PLANE_PATH = (
    "M21 12c0-.8-.7-1.4-1.5-1.4h-4.9L10 3H8l2.4 7.6H5.8L4.3 8.6H2.8l1 3.4-1 3.4h1.5l1.5-2h4.6"
    "L8 21h2l4.6-7.6h4.9c.8 0 1.5-.6 1.5-1.4Z"
)

ICONS: dict[str, Markup] = {name: Markup(markup) for name, markup in _ICON_MARKUP.items()}


def icon(name: str) -> Markup:
    """Markup for `name`, falling back to the compass for unknown keys."""
    return ICONS.get(name, ICONS["compass"])
