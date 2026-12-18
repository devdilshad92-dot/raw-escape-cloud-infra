export const MAX_SAVED_VIEWS = 10;

/**
 * Filter state stored in a saved view.
 * NEVER includes search text or any personal data.
 */
export interface SavedBookingViewFilters {
  statusFilter: string;
  tripFilter: string;
  batchFilter: string;
  sourceFilter: string;
  dateFrom: string;
  dateTo: string;
}

export interface SavedBookingView extends SavedBookingViewFilters {
  id: string;
  name: string;
}

export function savedViewsStorageKey(adminId: string): string {
  return `re_admin_booking_views_${adminId}`;
}

function sanitizeFilters(raw: Partial<SavedBookingViewFilters>): SavedBookingViewFilters {
  return {
    statusFilter: typeof raw.statusFilter === 'string' ? raw.statusFilter : 'ALL',
    tripFilter: typeof raw.tripFilter === 'string' ? raw.tripFilter : 'ALL',
    batchFilter: typeof raw.batchFilter === 'string' ? raw.batchFilter : 'ALL',
    sourceFilter: typeof raw.sourceFilter === 'string' ? raw.sourceFilter : 'ALL',
    dateFrom: typeof raw.dateFrom === 'string' ? raw.dateFrom : '',
    dateTo: typeof raw.dateTo === 'string' ? raw.dateTo : '',
  };
}

export function loadSavedViews(adminId: string): SavedBookingView[] {
  if (!adminId || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(savedViewsStorageKey(adminId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object'))
      .slice(0, MAX_SAVED_VIEWS)
      .map((v, idx) => ({
        id: typeof v.id === 'string' && v.id ? v.id : `view-${idx}`,
        name: typeof v.name === 'string' && v.name.trim() ? v.name.trim().slice(0, 40) : `View ${idx + 1}`,
        ...sanitizeFilters(v as Partial<SavedBookingViewFilters>),
      }));
  } catch {
    return [];
  }
}

export function persistSavedViews(adminId: string, views: SavedBookingView[]): void {
  if (!adminId || typeof window === 'undefined') return;
  try {
    // Strip any unexpected fields so search text or personal data can never be persisted.
    const clean = views.slice(0, MAX_SAVED_VIEWS).map((v) => ({
      id: v.id,
      name: v.name.trim().slice(0, 40),
      ...sanitizeFilters(v),
    }));
    window.localStorage.setItem(savedViewsStorageKey(adminId), JSON.stringify(clean));
  } catch {
    // Storage quota or privacy mode errors should not break the bookings UI.
  }
}

export function makeViewId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `v-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
