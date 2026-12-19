import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import {
  getSystemPrefersDark,
  readAdminThemePreference,
  resolveAdminTheme,
  saveAdminThemePreference,
  syncAdminThemeRoot,
  type AdminThemePreference,
  type ResolvedAdminTheme,
} from '../utils/adminTheme';

/**
 * Manages the admin-only Light / Dark / System theme preference.
 * Cleans up the root data attribute when leaving admin routes so the public site stays light.
 */
export function useAdminTheme() {
  const [preference, setPreferenceState] = useState<AdminThemePreference>(() =>
    readAdminThemePreference(),
  );
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    getSystemPrefersDark(),
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => setSystemPrefersDark(event.matches);
    setSystemPrefersDark(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const resolved: ResolvedAdminTheme = resolveAdminTheme(preference, systemPrefersDark);

  // Before paint, so a dark admin never flashes light.
  useLayoutEffect(() => {
    syncAdminThemeRoot(resolved);
    return () => {
      syncAdminThemeRoot(null);
    };
  }, [resolved]);

  const setPreference = useCallback((next: AdminThemePreference) => {
    setPreferenceState(next);
    saveAdminThemePreference(next);
  }, []);

  return {
    preference,
    resolved,
    isDark: resolved === 'dark',
    setPreference,
  };
}
