import type { AdminTabKey } from './adminRoles';

/**
 * Per-admin UI preferences stored in localStorage.
 * Only tab keys, density, and column keys are persisted — never business or personal data.
 */

export type AdminTableDensity = 'comfortable' | 'compact';

/** Booking table columns that may be hidden. Reference and Status are always visible. */
export type BookingOptionalColumnKey = 'lead' | 'seats' | 'amount' | 'actions';

export interface BookingColumnMeta {
  key: BookingOptionalColumnKey;
  label: string;
}

export const BOOKING_OPTIONAL_COLUMNS: readonly BookingColumnMeta[] = [
  { key: 'lead', label: 'Lead Traveler' },
  { key: 'seats', label: 'Seats' },
  { key: 'amount', label: 'Amount' },
  { key: 'actions', label: 'Actions' },
] as const;

const VALID_BOOKING_COLUMNS = new Set<BookingOptionalColumnKey>(
  BOOKING_OPTIONAL_COLUMNS.map((c) => c.key),
);

export const MAX_PINNED_TABS = 5;
export const MAX_RECENT_TABS = 5;

export interface AdminPreferences {
  pinnedTabs: AdminTabKey[];
  recentTabs: AdminTabKey[];
  tableDensity: AdminTableDensity;
  hiddenBookingColumns: BookingOptionalColumnKey[];
}

export function defaultAdminPreferences(): AdminPreferences {
  return {
    pinnedTabs: [],
    recentTabs: [],
    tableDensity: 'comfortable',
    hiddenBookingColumns: [],
  };
}

export function adminPreferencesStorageKey(adminId: string): string {
  return `raw-escape-admin-prefs:${adminId}`;
}

function sanitizeTabList(
  raw: unknown,
  allowedSet: Set<AdminTabKey>,
  limit: number,
): AdminTabKey[] {
  if (!Array.isArray(raw)) return [];
  const out: AdminTabKey[] = [];
  const seen = new Set<AdminTabKey>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const key = item as AdminTabKey;
    if (!allowedSet.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
    if (out.length >= limit) break;
  }
  return out;
}

function sanitizeHiddenColumns(raw: unknown): BookingOptionalColumnKey[] {
  if (!Array.isArray(raw)) return [];
  const out: BookingOptionalColumnKey[] = [];
  const seen = new Set<BookingOptionalColumnKey>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const col = item as BookingOptionalColumnKey;
    if (!VALID_BOOKING_COLUMNS.has(col) || seen.has(col)) continue;
    seen.add(col);
    out.push(col);
  }
  return out;
}

export function validateAdminPreferences(
  raw: unknown,
  allowedTabs: readonly AdminTabKey[],
): AdminPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return defaultAdminPreferences();
  }
  const obj = raw as Record<string, unknown>;
  const allowedSet = new Set<AdminTabKey>(allowedTabs);
  const density: AdminTableDensity =
    obj.tableDensity === 'compact' ? 'compact' : 'comfortable';
  return {
    pinnedTabs: sanitizeTabList(obj.pinnedTabs, allowedSet, MAX_PINNED_TABS),
    recentTabs: sanitizeTabList(obj.recentTabs, allowedSet, MAX_RECENT_TABS),
    tableDensity: density,
    hiddenBookingColumns: sanitizeHiddenColumns(obj.hiddenBookingColumns),
  };
}

export function loadAdminPreferences(
  adminId: string,
  allowedTabs: readonly AdminTabKey[],
): AdminPreferences {
  if (typeof window === 'undefined' || !adminId) {
    return defaultAdminPreferences();
  }
  try {
    const text = window.localStorage.getItem(adminPreferencesStorageKey(adminId));
    if (!text) return defaultAdminPreferences();
    const parsed: unknown = JSON.parse(text);
    return validateAdminPreferences(parsed, allowedTabs);
  } catch {
    return defaultAdminPreferences();
  }
}

export function saveAdminPreferences(adminId: string, prefs: AdminPreferences): void {
  if (typeof window === 'undefined' || !adminId) return;
  try {
    window.localStorage.setItem(adminPreferencesStorageKey(adminId), JSON.stringify(prefs));
  } catch {
    // Ignore storage access errors.
  }
}

export function togglePinnedTab(
  prefs: AdminPreferences,
  tab: AdminTabKey,
  allowedTabs: readonly AdminTabKey[],
): AdminPreferences {
  const allowedSet = new Set<AdminTabKey>(allowedTabs);
  if (!allowedSet.has(tab)) return prefs;
  if (prefs.pinnedTabs.includes(tab)) {
    return { ...prefs, pinnedTabs: prefs.pinnedTabs.filter((t) => t !== tab) };
  }
  if (prefs.pinnedTabs.length >= MAX_PINNED_TABS) {
    return prefs;
  }
  return { ...prefs, pinnedTabs: [...prefs.pinnedTabs, tab] };
}

export function recordRecentTab(
  prefs: AdminPreferences,
  tab: AdminTabKey,
  allowedTabs: readonly AdminTabKey[],
): AdminPreferences {
  const allowedSet = new Set<AdminTabKey>(allowedTabs);
  if (!allowedSet.has(tab)) return prefs;
  if (prefs.recentTabs[0] === tab) return prefs;
  const next = [tab, ...prefs.recentTabs.filter((t) => t !== tab)].slice(0, MAX_RECENT_TABS);
  return { ...prefs, recentTabs: next };
}

export function setTableDensity(
  prefs: AdminPreferences,
  density: AdminTableDensity,
): AdminPreferences {
  if (prefs.tableDensity === density) return prefs;
  return { ...prefs, tableDensity: density };
}

export function toggleBookingColumn(
  prefs: AdminPreferences,
  column: BookingOptionalColumnKey,
): AdminPreferences {
  if (!VALID_BOOKING_COLUMNS.has(column)) return prefs;
  const isHidden = prefs.hiddenBookingColumns.includes(column);
  const next = isHidden
    ? prefs.hiddenBookingColumns.filter((c) => c !== column)
    : [...prefs.hiddenBookingColumns, column];
  return { ...prefs, hiddenBookingColumns: next };
}
