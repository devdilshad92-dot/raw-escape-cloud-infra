/** Helpers for document metadata built from CMS-backed API data. */

const MAX_DESCRIPTION_LENGTH = 160;

/** Public site origin configured at build time; canonical URLs are omitted when unset. */
export function getPublicSiteUrl(): string | null {
  const raw = (import.meta.env.VITE_PUBLIC_SITE_URL ?? '').trim().replace(/\/+$/, '');
  return /^https?:\/\/\S+$/.test(raw) ? raw : null;
}

/** "Page | Site" by default; "Site | Page" when `siteTitleFirst` (homepage). */
export function buildPageTitle(
  title?: string | null,
  siteTitle?: string | null,
  siteTitleFirst = false,
): string | null {
  const page = title?.trim();
  const site = siteTitle?.trim();
  if (page && site && page !== site) {
    return siteTitleFirst ? `${site} | ${page}` : `${page} | ${site}`;
  }
  return page || site || null;
}

export function truncateDescription(text?: string | null): string | null {
  const normalized = text?.replace(/\s+/g, ' ').trim();
  if (!normalized) return null;
  if (normalized.length <= MAX_DESCRIPTION_LENGTH) return normalized;
  const cut = normalized.slice(0, MAX_DESCRIPTION_LENGTH - 1);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 80 ? cut.lastIndexOf(' ') : cut.length)}…`;
}

/** Serialize JSON-LD so CMS text can never close the surrounding <script> element. */
export function serializeJsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

/** Resolve https URLs as-is and same-origin paths against the public site origin. */
export function toAbsoluteUrl(url: string, origin: string | null): string | null {
  if (/^https:\/\//.test(url)) return url;
  if (origin && url.startsWith('/') && !url.startsWith('//')) return `${origin}${url}`;
  return null;
}
