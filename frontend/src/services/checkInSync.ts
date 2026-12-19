import type { DepartureBookingRow } from '../types/departures';
import { createCheckInQueue, type QueuedCheckIn } from '../utils/checkInQueue';
import { toggleAdminBookingCheckIn } from './adminCmsApi';

/**
 * One check-in queue for the whole admin session.
 *
 * It lives outside the roster so leaving a departure does not lose check-ins made without
 * signal. Memory only: nothing about customers is written to the device.
 */
export interface CheckInSyncState {
  pending: QueuedCheckIn[];
  /** Message per booking for check-ins the server refused. */
  rejected: Record<string, string>;
}

const REQUEST_TIMEOUT_MS = 12_000;

type GetToken = () => Promise<string | null>;

let getToken: GetToken | null = null;
let ownerId: string | null = null;
let state: CheckInSyncState = { pending: [], rejected: {} };
const listeners = new Set<() => void>();

function publish(next: Partial<CheckInSyncState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

/** A hanging request on a weak signal must give up so the check-in can be queued. */
export async function sendCheckIn(
  token: string,
  item: Pick<QueuedCheckIn, 'bookingId' | 'travelerId' | 'checkedIn'> & { occurredAt?: string },
): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    await toggleAdminBookingCheckIn(
      token,
      item.bookingId,
      item.checkedIn,
      item.travelerId,
      item.occurredAt,
      controller.signal,
    );
  } finally {
    clearTimeout(timer);
  }
}

function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = '';
}

const queue = createCheckInQueue(
  async (item) => {
    const token = await getToken?.();
    if (!token) throw new Error('Session expired. Please sign in again.');
    await sendCheckIn(token, item);
  },
  {
    onCountChange: (count) => {
      if (count > 0) {
        queue.start();
        window.addEventListener('beforeunload', warnBeforeUnload);
      } else {
        queue.stop();
        window.removeEventListener('beforeunload', warnBeforeUnload);
      }
      publish({ pending: queue.getItems() });
    },
    onRejected: (item, message) =>
      publish({ rejected: { ...state.rejected, [item.bookingId]: message } }),
  },
);

export const checkInSync = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getState: () => state,
  setTokenSource(source: GetToken) {
    getToken = source;
  },
  enqueue: (item: QueuedCheckIn) => queue.enqueue(item),
  flush: () => queue.flush(),
  clearRejected(bookingId: string) {
    if (!(bookingId in state.rejected)) return;
    const rejected = { ...state.rejected };
    delete rejected[bookingId];
    publish({ rejected });
  },
  /** Check-ins belong to the person who made them; another sign-in must not send them. */
  setOwner(adminId: string | null) {
    if (ownerId !== null && ownerId !== adminId) checkInSync.reset();
    ownerId = adminId;
  },
  reset() {
    queue.clear();
    publish({ pending: [], rejected: {} });
  },
};

/** Show queued check-ins on the booking before the server has confirmed them. */
export function withPendingCheckIns(
  booking: DepartureBookingRow,
  pending: QueuedCheckIn[],
): DepartureBookingRow {
  const mine = pending.filter((item) => item.bookingId === booking.id);
  if (mine.length === 0) return booking;
  let { travelers, checkedInAt } = booking;
  for (const item of mine) {
    const at = (current: string | null) => (item.checkedIn ? (current ?? item.occurredAt) : null);
    travelers = travelers.map((t) =>
      item.travelerId && item.travelerId !== t.id ? t : { ...t, checkedInAt: at(t.checkedInAt) },
    );
    if (item.travelerId) {
      const everyone =
        travelers.length >= booking.seatCount && travelers.every((t) => Boolean(t.checkedInAt));
      checkedInAt = everyone ? (checkedInAt ?? item.occurredAt) : null;
    } else {
      checkedInAt = at(checkedInAt);
    }
  }
  return { ...booking, travelers, checkedInAt };
}
