/**
 * Client-side mirror of the backend allow-list in `backend/app/core/url_safety.py`.
 * The backend remains authoritative; this only gives admins immediate feedback.
 */

// Whitespace, ASCII control characters, and backslashes (browsers treat `\` like `/`).
// eslint-disable-next-line no-control-regex -- control characters are exactly what we reject
const FORBIDDEN_CHARS = /[\s\u0000-\u001f\u007f\\]/;
const ANCHOR = /^#[A-Za-z0-9_\-:.]+$/;

export function isHttpsUrl(value: string): boolean {
  if (!value || FORBIDDEN_CHARS.test(value) || !value.toLowerCase().startsWith('https://')) {
    return false;
  }
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function isRelativePath(value: string): boolean {
  return value.startsWith('/') && !value.startsWith('//') && !FORBIDDEN_CHARS.test(value);
}

export function isAnchor(value: string): boolean {
  return ANCHOR.test(value);
}

/** CTA links: https:// URLs, same-site /paths, or in-page #anchors. */
export function isSafeCtaLink(value: string): boolean {
  return isHttpsUrl(value) || isRelativePath(value) || isAnchor(value);
}
