import { useCallback, useEffect, useState } from 'react';
import type { AdminTabKey } from '../utils/adminRoles';
import {
  defaultAdminPreferences,
  loadAdminPreferences,
  recordRecentTab,
  saveAdminPreferences,
  setTableDensity,
  toggleBookingColumn,
  togglePinnedTab,
  type AdminPreferences,
  type AdminTableDensity,
  type BookingOptionalColumnKey,
} from '../utils/adminPreferences';

/**
 * Per-admin navigation & table preferences backed by localStorage (keys only, no data).
 */
export function useAdminPreferences(adminId: string | undefined, allowedTabs: readonly AdminTabKey[]) {
  const [prefs, setPrefs] = useState<AdminPreferences>(() =>
    adminId ? loadAdminPreferences(adminId, allowedTabs) : defaultAdminPreferences(),
  );

  useEffect(() => {
    if (!adminId) {
      setPrefs(defaultAdminPreferences());
      return;
    }
    setPrefs(loadAdminPreferences(adminId, allowedTabs));
  }, [adminId, allowedTabs]);

  const update = useCallback(
    (updater: (prev: AdminPreferences) => AdminPreferences) => {
      setPrefs((prev) => {
        const next = updater(prev);
        if (next !== prev && adminId) {
          saveAdminPreferences(adminId, next);
        }
        return next;
      });
    },
    [adminId],
  );

  const togglePin = useCallback(
    (tab: AdminTabKey) => update((prev) => togglePinnedTab(prev, tab, allowedTabs)),
    [update, allowedTabs],
  );

  const markVisited = useCallback(
    (tab: AdminTabKey) => update((prev) => recordRecentTab(prev, tab, allowedTabs)),
    [update, allowedTabs],
  );

  const changeDensity = useCallback(
    (density: AdminTableDensity) => update((prev) => setTableDensity(prev, density)),
    [update],
  );

  const toggleColumn = useCallback(
    (column: BookingOptionalColumnKey) => update((prev) => toggleBookingColumn(prev, column)),
    [update],
  );

  return {
    prefs,
    togglePin,
    markVisited,
    changeDensity,
    toggleColumn,
  };
}
