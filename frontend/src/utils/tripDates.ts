/** Calendar helpers for departure dates, which the API sends as plain `YYYY-MM-DD`. */

function parseDay(iso: string): Date | null {
  const date = new Date(`${iso}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** e.g. "18 Jul 2026 – 19 Jul 2026". */
export function formatDateRange(startDate: string, endDate: string): string {
  const start = parseDay(startDate);
  const end = parseDay(endDate);
  if (!start || !end) return `${startDate} – ${endDate}`;
  const formatter = new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  if (startDate === endDate) return formatter.format(start);
  return `${formatter.format(start)} – ${formatter.format(end)}`;
}

/** e.g. "Sat – Sun", or "Sat" for a one-day trip; null for unreadable dates. */
export function formatWeekdayRange(startDate: string, endDate: string): string | null {
  const start = parseDay(startDate);
  const end = parseDay(endDate);
  if (!start || !end) return null;
  const formatter = new Intl.DateTimeFormat('en-IN', { weekday: 'short' });
  return startDate === endDate
    ? formatter.format(start)
    : `${formatter.format(start)} – ${formatter.format(end)}`;
}

/** Short option text, e.g. "18 Jul – 19 Jul". */
export function formatShortRange(startDate: string, endDate: string): string {
  const formatter = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' });
  const short = (iso: string) => {
    const date = parseDay(iso);
    return date ? formatter.format(date) : iso;
  };
  return startDate === endDate ? short(startDate) : `${short(startDate)} – ${short(endDate)}`;
}

/** Departure months in date order, e.g. [{ key: "2026-07", label: "Jul 2026" }]. */
export function departureMonths(startDates: string[]): { key: string; label: string }[] {
  const formatter = new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric' });
  return [...new Set(startDates.map((iso) => iso.slice(0, 7)))].sort().map((key) => {
    const first = parseDay(`${key}-01`);
    return { key, label: first ? formatter.format(first) : key };
  });
}
