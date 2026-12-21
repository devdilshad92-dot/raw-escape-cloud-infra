import { ApiError } from '../services/apiError';

/** True when the server refused a save because the roster changed since it was loaded. */
export function isRosterStale(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409 && err.code === 'roster_stale';
}

export const ROSTER_RELOAD_FAILED = 'Could not reload. Try again.';
