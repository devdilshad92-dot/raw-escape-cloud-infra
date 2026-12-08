/** Fired when an admin API call is rejected with 401 so the auth provider can recover. */
export const ADMIN_SESSION_INVALID_EVENT = 'raw-escape:admin-session-invalid';

/** Refresh this long before the access token's stated expiry to absorb clock skew. */
export const ACCESS_TOKEN_REFRESH_MARGIN_MS = 30_000;

export function notifyAdminSessionInvalid(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(ADMIN_SESSION_INVALID_EVENT));
  }
}
