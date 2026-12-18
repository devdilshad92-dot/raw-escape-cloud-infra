/** Batch lifecycle helpers. Raw Escape runs on India time, so "today" is IST. */

/** Today's date in IST as `YYYY-MM-DD`, comparable with batch ISO dates. */
export function todayIst(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** A batch whose end date has passed is completed, whatever its stored status. */
export function isBatchCompleted(batch: { endDate: string }, today: string = todayIst()): boolean {
  return batch.endDate < today;
}

/** Date and time in India, whatever time zone the device is set to. */
export function formatDateTimeIst(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** "2026-01-05" as "5 Jan 2026". */
export function formatIsoDate(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString('en-IN', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}
