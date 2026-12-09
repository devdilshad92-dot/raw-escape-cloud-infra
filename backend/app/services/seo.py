from xml.sax.saxutils import escape

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Trip
from app.models.trip import publicly_listed

# Static customer routes worth indexing. Booking, confirmation, and admin pages are
# deliberately excluded: they are user-specific or private.
_STATIC_PATHS: tuple[tuple[str, str, str], ...] = (
    ("/", "daily", "1.0"),
    ("/destinations", "daily", "0.9"),
)


def _url_entry(loc: str, changefreq: str, priority: str, lastmod: str | None = None) -> str:
    lastmod_tag = f"<lastmod>{lastmod}</lastmod>" if lastmod else ""
    return (
        f"<url><loc>{escape(loc)}</loc>{lastmod_tag}"
        f"<changefreq>{changefreq}</changefreq><priority>{priority}</priority></url>"
    )


async def build_sitemap_xml(db: AsyncSession, *, site_url: str) -> str:
    """Build a sitemap listing the public pages and every published trip detail page."""
    base = site_url.rstrip("/")
    result = await db.execute(
        select(Trip.slug, Trip.updated_at)
        .where(publicly_listed())
        .order_by(Trip.slug.asc())
    )

    entries = [_url_entry(f"{base}{path}", freq, prio) for path, freq, prio in _STATIC_PATHS]
    entries.extend(
        _url_entry(
            f"{base}/destinations/{slug}",
            "weekly",
            "0.8",
            lastmod=updated_at.date().isoformat() if updated_at else None,
        )
        for slug, updated_at in result.all()
    )

    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
        + "".join(entries)
        + "</urlset>\n"
    )
