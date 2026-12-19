/**
 * Lets an open editor ask before the dashboard switches away from it, and keeps its unsaved
 * work in memory if the browser Back button leaves anyway. Nothing is written to storage.
 */
type Guard = (proceed: () => void) => void;

let guard: Guard | null = null;
const kept = new Map<string, unknown>();

export function setLeaveGuard(next: Guard | null): void {
  guard = next;
}

/** Runs `proceed` now, or hands it to the open editor, which may run it later. */
export function leaveEditor(proceed: () => void): void {
  if (guard) guard(proceed);
  else proceed();
}

/** Keeps unsaved work, or forgets it when there is none. */
export function keepUnsaved(key: string, work: unknown): void {
  if (work === null || work === undefined) kept.delete(key);
  else kept.set(key, work);
}

export function peekUnsaved<T>(key: string): T | null {
  return (kept.get(key) as T | undefined) ?? null;
}
