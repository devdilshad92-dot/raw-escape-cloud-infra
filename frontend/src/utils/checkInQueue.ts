import { ApiError } from '../services/apiError';

/**
 * In-memory retry queue for failed check-in requests on weak trail signals.
 *
 * Intentionally holds ZERO data in localStorage, sessionStorage, or IndexedDB:
 * full offline persistence awaits the owner's data-retention decision.
 */
export interface QueuedCheckIn {
  bookingId: string;
  travelerId?: string;
  checkedIn: boolean;
  occurredAt: string;
}

export interface CheckInQueueOptions {
  retryIntervalMs?: number;
  onSynced?: (item: QueuedCheckIn) => void;
  onRejected?: (item: QueuedCheckIn, errorMessage: string) => void;
  onCountChange?: (count: number) => void;
}

export interface CheckInQueue {
  enqueue: (item: QueuedCheckIn) => void;
  flush: () => Promise<void>;
  getItems: () => QueuedCheckIn[];
  getCount: () => number;
  clear: () => void;
  start: () => void;
  stop: () => void;
}

function itemKey(item: Pick<QueuedCheckIn, 'bookingId' | 'travelerId'>): string {
  return `${item.bookingId}:${item.travelerId ?? '__all__'}`;
}

/** 4xx answers that pass with time: expired session, timeout, too early, rate limit. */
const RETRYABLE_STATUSES = new Set([401, 408, 425, 429]);

/** True when the server understood the request and refused it, so retrying cannot help. */
export function isClientError(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    err.status >= 400 &&
    err.status < 500 &&
    !RETRYABLE_STATUSES.has(err.status)
  );
}

export function createCheckInQueue(
  send: (item: QueuedCheckIn) => Promise<unknown>,
  options: CheckInQueueOptions = {},
): CheckInQueue {
  const retryIntervalMs = options.retryIntervalMs ?? 20_000;
  let items: QueuedCheckIn[] = [];
  let flushing = false;
  let timerId: ReturnType<typeof setInterval> | null = null;
  let started = false;

  const emitCount = () => {
    options.onCountChange?.(items.length);
  };

  const enqueue = (next: QueuedCheckIn) => {
    const key = itemKey(next);
    const nextAt = new Date(next.occurredAt).getTime();
    const existing = items.find((entry) => itemKey(entry) === key);
    if (existing && new Date(existing.occurredAt).getTime() > nextAt) return;
    // Newest value wins and goes last, so it is also the last one the server sees. A
    // whole-booking change replaces everything queued for the people in that booking.
    items = items.filter(
      (entry) =>
        itemKey(entry) !== key && (next.travelerId || entry.bookingId !== next.bookingId),
    );
    items = [...items, next];
    emitCount();
  };

  const flush = async (): Promise<void> => {
    if (flushing || items.length === 0) return;
    flushing = true;
    try {
      while (items.length > 0) {
        const current = items[0];
        try {
          await send(current);
          items = items.filter((entry) => entry !== current);
          emitCount();
          options.onSynced?.(current);
        } catch (err) {
          if (isClientError(err)) {
            items = items.filter((entry) => entry !== current);
            emitCount();
            options.onRejected?.(
              current,
              err instanceof Error ? err.message : 'Check-in rejected by server.',
            );
            continue;
          }
          // No signal, server trouble or an expired session: keep it for the next retry.
          break;
        }
      }
    } finally {
      flushing = false;
    }
  };

  const handleOnline = () => {
    void flush();
  };

  const start = () => {
    if (started) return;
    started = true;
    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline);
      timerId = setInterval(() => {
        if (items.length > 0) {
          void flush();
        }
      }, retryIntervalMs);
    }
  };

  const stop = () => {
    if (!started) return;
    started = false;
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleOnline);
    }
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  };

  const clear = () => {
    items = [];
    emitCount();
  };

  return {
    enqueue,
    flush,
    getItems: () => [...items],
    getCount: () => items.length,
    clear,
    start,
    stop,
  };
}
