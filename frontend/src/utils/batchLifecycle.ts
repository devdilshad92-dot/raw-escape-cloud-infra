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
