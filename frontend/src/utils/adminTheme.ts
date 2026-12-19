/**
 * Admin-only theme preference helpers.
 * Only the preference string ('light' | 'dark' | 'system') is stored in localStorage.
 * The public site is never affected.
 */

export type AdminThemePreference = 'light' | 'dark' | 'system';
export type ResolvedAdminTheme = 'light' | 'dark';

export const ADMIN_THEME_STORAGE_KEY = 'raw-escape-admin-theme';

const VALID_PREFERENCES = new Set<AdminThemePreference>(['light', 'dark', 'system']);

export function readAdminThemePreference(): AdminThemePreference {
  if (typeof window === 'undefined') return 'light';
  try {
    const raw = window.localStorage.getItem(ADMIN_THEME_STORAGE_KEY);
    if (raw && VALID_PREFERENCES.has(raw as AdminThemePreference)) {
      return raw as AdminThemePreference;
    }
  } catch {
    // Ignore storage access errors (private browsing, quota, etc.).
  }
  return 'light';
}

export function saveAdminThemePreference(preference: AdminThemePreference): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ADMIN_THEME_STORAGE_KEY, preference);
  } catch {
    // Ignore storage access errors.
  }
}

export function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function resolveAdminTheme(
  preference: AdminThemePreference,
  prefersDark: boolean = getSystemPrefersDark(),
): ResolvedAdminTheme {
  if (preference === 'system') {
    return prefersDark ? 'dark' : 'light';
  }
  return preference;
}

/**
 * Sync the theme attribute on <html> only for admin routes so portals and
 * first-paint CSS have dark tokens immediately without touching public pages.
 */
export function syncAdminThemeRoot(resolved: ResolvedAdminTheme | null): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (resolved === 'dark') {
    root.dataset.adminTheme = 'dark';
  } else {
    delete root.dataset.adminTheme;
  }
}
