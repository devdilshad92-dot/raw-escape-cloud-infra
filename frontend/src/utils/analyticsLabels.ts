import { todayIst } from './batchLifecycle';

export function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  parsed.setUTCDate(parsed.getUTCDate() + deltaDays);
  return parsed.toISOString().slice(0, 10);
}

export function presetRange(days: number, today: string = todayIst()): { from: string; to: string } {
  return { from: shiftIsoDate(today, -(days - 1)), to: today };
}

export function formatPaiseInr(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return '—';
  return (paise / 100).toLocaleString('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: paise % 100 === 0 ? 0 : 2,
  });
}

export function formatDeltaWords(
  current: number | null | undefined,
  previous: number | null | undefined,
  opts: { isPctPoints?: boolean } = {},
): string | null {
  if (current === null || current === undefined || previous === null || previous === undefined) {
    return null;
  }
  const diff = current - previous;
  if (Math.abs(diff) < 0.05) return 'No change vs previous';
  const arrow = diff > 0 ? '↑' : '↓';
  const word = diff > 0 ? 'up' : 'down';
  if (opts.isPctPoints) {
    return `${arrow} ${word} ${Math.abs(diff).toFixed(1)} pp vs previous`;
  }
  if (previous === 0) {
    return `${arrow} ${word} (prev 0)`;
  }
  const pct = Math.abs((diff / previous) * 100).toFixed(0);
  return `${arrow} ${word} ${pct}% vs previous`;
}

export const BOOKING_SOURCE_LABELS: Record<string, string> = {
  WEBSITE: 'Website',
  WHATSAPP: 'WhatsApp',
  PHONE: 'Phone',
  WALK_IN: 'Walk-in',
  INSTAGRAM: 'Instagram',
};

export const LEAD_SOURCE_LABELS: Record<string, string> = {
  WEBSITE_POPUP: 'Website Popup',
  ENQUIRE_LINK: 'Enquire Link',
  INSTAGRAM: 'Instagram',
  WHATSAPP: 'WhatsApp',
  META_AD: 'Meta Ad',
  SEASON_NOTIFY: 'Season Notify',
};

export const RUN_STATUS_LABELS: Record<string, string> = {
  DONE: 'Completed',
  FAILED: 'Failed',
  SKIPPED: 'Skipped',
};

export const STAFF_ROLE_LABELS: Record<string, string> = {
  super_admin: 'Super Admin',
  operations_manager: 'Operations Manager',
  finance_manager: 'Finance Manager',
  content_manager: 'Content Manager',
  trek_leader: 'Trek Leader',
};

export const TASK_PRIORITY_LABELS: Record<string, string> = {
  LOW: 'Low',
  MEDIUM: 'Medium',
  HIGH: 'High',
  CRITICAL: 'Critical',
};

export function humanSourceLabel(source: string): string {
  return BOOKING_SOURCE_LABELS[source] ?? LEAD_SOURCE_LABELS[source] ?? source;
}

const SUBJECT_LABELS: Record<string, string> = {
  lead: 'Lead',
  booking: 'Booking',
  batch: 'Departure',
};

/** Customer tags belong to one person, so departure-wide triggers cannot use them. */
export const DEPARTURE_WIDE_TRIGGERS: readonly string[] = [
  'DEPARTURE_IN_DAYS',
  'WAITLIST_SEATS_FREE',
  'DEPARTURE_NOT_READY',
];

export function subjectLabel(subjectType: string): string {
  return SUBJECT_LABELS[subjectType] ?? subjectType;
}

/** '2026-02' → 'Feb 2026'. */
export function formatMonthKey(month: string): string {
  const parsed = new Date(`${month}-01T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return month;
  return parsed.toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}
