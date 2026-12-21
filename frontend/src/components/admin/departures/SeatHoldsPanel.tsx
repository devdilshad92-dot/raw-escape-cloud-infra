import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  createSeatHold,
  extendSeatHold,
  listSeatHolds,
  releaseSeatHold,
  type SeatHold,
  type SeatHoldStatus,
} from '../../../services/seatHoldsApi';

interface SeatHoldsPanelProps {
  batchId: string;
  getToken: () => Promise<string | null>;
  canManage: boolean;
  onChanged?: () => void;
}

const STATUS_META: Record<SeatHoldStatus, { label: string; className: string }> = {
  ACTIVE: {
    label: 'Active',
    className: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  },
  RELEASED: {
    label: 'Released',
    className: 'border-admin-gray-300 bg-admin-gray-100 text-admin-gray-700',
  },
  EXPIRED: {
    label: 'Expired',
    className: 'border-amber-300 bg-amber-50 text-amber-800',
  },
  CONVERTED: {
    label: 'Booked',
    className: 'border-admin-green-300 bg-admin-green-50 text-admin-green-800',
  },
};

function formatTimeLeft(hold: SeatHold): string {
  if (hold.status !== 'ACTIVE') {
    return STATUS_META[hold.status].label;
  }
  const rawMinutes =
    typeof hold.minutesLeft === 'number'
      ? hold.minutesLeft
      : Math.floor((new Date(hold.expiresAt).getTime() - Date.now()) / 60_000);
  const minutes = Math.max(0, Math.floor(rawMinutes));
  if (minutes < 60) {
    return `Expires in ${minutes} min`;
  }
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  return days > 0 ? `Expires in ${days}d ${hours}h` : `Expires in ${hours}h`;
}

function toLocalDateTimeInput(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function toIsoString(localValue: string): string | null {
  const trimmed = localValue.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

export function SeatHoldsPanel({
  batchId,
  getToken,
  canManage,
  onChanged,
}: SeatHoldsPanelProps) {
  const [holds, setHolds] = useState<SeatHold[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlightRef = useRef(false);

  const [extendingId, setExtendingId] = useState<string | null>(null);
  const [extendValue, setExtendValue] = useState('');
  const [releasingId, setReleasingId] = useState<string | null>(null);
  const [releaseReason, setReleaseReason] = useState('');

  const [label, setLabel] = useState('');
  const [seatsInput, setSeatsInput] = useState('');
  const [expiresInput, setExpiresInput] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Your session has expired. Please sign in again.');
        const data = await listSeatHolds(token, { batchId }, signal);
        if (!signal?.aborted) setHolds(data);
      } catch (err) {
        if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
        setError(err instanceof Error ? err.message : 'Could not load seat holds.');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [batchId, getToken],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    const trimmedLabel = label.trim();
    if (!trimmedLabel) {
      setError('Enter a group or organization name.');
      return;
    }

    const seats = Number(seatsInput);
    if (!Number.isInteger(seats) || seats <= 0) {
      setError('Enter a whole number of seats greater than zero.');
      return;
    }

    const expiresAt = toIsoString(expiresInput);
    if (!expiresAt) {
      setError('Choose a valid hold expiry date and time.');
      return;
    }

    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setBusy(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your session has expired. Please sign in again.');
      const trimmedNote = note.trim();
      await createSeatHold(token, {
        batchId,
        label: trimmedLabel,
        seats,
        expiresAt,
        ...(trimmedNote ? { note: trimmedNote } : {}),
      });
      setLabel('');
      setSeatsInput('');
      setExpiresInput('');
      setNote('');
      await load();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create seat hold.');
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };

  const handleExtend = async (hold: SeatHold) => {
    setError(null);
    const expiresAt = toIsoString(extendValue);
    if (!expiresAt) {
      setError('Choose a valid new expiry date and time.');
      return;
    }

    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setBusy(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your session has expired. Please sign in again.');
      await extendSeatHold(token, hold.id, { expiresAt });
      setExtendingId(null);
      setExtendValue('');
      await load();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not extend seat hold.');
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };

  const handleRelease = async (hold: SeatHold) => {
    setError(null);
    const reason = releaseReason.trim();
    if (reason.length < 3 || reason.length > 200) {
      setError('Enter a release reason between 3 and 200 characters.');
      return;
    }

    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setBusy(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your session has expired. Please sign in again.');
      await releaseSeatHold(token, hold.id, { reason });
      setReleasingId(null);
      setReleaseReason('');
      await load();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not release seat hold.');
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };

  return (
    <section aria-label="Seat holds for groups" className="studio-card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-admin-gray-900">Seat holds for groups</h3>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"
        >
          {error}
        </p>
      )}

      {loading && (
        <p aria-busy="true" className="text-sm text-admin-gray-500">
          Loading seat holds…
        </p>
      )}

      {!loading && holds.length === 0 && (
        <p className="rounded-xl border border-dashed border-admin-gray-300 bg-admin-gray-50 px-3 py-4 text-center text-sm text-admin-gray-600">
          No seats are held for groups on this departure.
        </p>
      )}

      {holds.length > 0 && (
        <ul className="divide-y divide-admin-gray-200 rounded-xl border border-admin-gray-200 bg-white">
          {holds.map((hold) => {
            const meta = STATUS_META[hold.status];
            const isActive = hold.status === 'ACTIVE';
            const isExtending = extendingId === hold.id;
            const isReleasing = releasingId === hold.id;

            return (
              <li key={hold.id} className="space-y-3 px-3 py-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="truncate text-sm font-semibold text-admin-gray-900">
                      {hold.label}
                    </p>
                    <p className="text-xs tabular-nums text-admin-gray-600">
                      {hold.seats} seats · {formatTimeLeft(hold)}
                    </p>
                    {hold.note && (
                      <p className="text-xs text-admin-gray-500">{hold.note}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full border px-2.5 py-1 text-xs font-medium ${meta.className}`}
                    >
                      {meta.label}
                    </span>
                    {canManage && isActive && !isExtending && !isReleasing && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setReleasingId(null);
                            setReleaseReason('');
                            setExtendingId(hold.id);
                            setExtendValue(toLocalDateTimeInput(hold.expiresAt));
                          }}
                          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-admin-gray-300 bg-white px-3 text-xs font-medium text-admin-gray-800 hover:bg-admin-gray-50 disabled:opacity-50"
                        >
                          Extend
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setExtendingId(null);
                            setExtendValue('');
                            setReleasingId(hold.id);
                            setReleaseReason('');
                          }}
                          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-medium text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                        >
                          Release
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {canManage && isActive && isExtending && (
                  <div className="space-y-2 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3">
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-admin-gray-700">
                        New expiry for {hold.label}
                      </span>
                      <input
                        type="datetime-local"
                        aria-label={`New expiry for ${hold.label}`}
                        value={extendValue}
                        onChange={(e) => setExtendValue(e.target.value)}
                        className="min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                      />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleExtend(hold)}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setExtendingId(null);
                          setExtendValue('');
                        }}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-medium text-admin-gray-800 hover:bg-admin-gray-50 disabled:opacity-50"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {canManage && isActive && isReleasing && (
                  <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50/60 p-3">
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-admin-gray-700">
                        Reason for releasing {hold.label}
                      </span>
                      <input
                        type="text"
                        aria-label={`Reason for releasing ${hold.label}`}
                        value={releaseReason}
                        onChange={(e) => setReleaseReason(e.target.value)}
                        placeholder="Why are these seats being released?"
                        maxLength={200}
                        className="min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                      />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRelease(hold)}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-rose-700 px-4 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
                      >
                        Confirm release
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setReleasingId(null);
                          setReleaseReason('');
                        }}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-medium text-admin-gray-800 hover:bg-admin-gray-50 disabled:opacity-50"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {canManage && (
        <form
          noValidate
          onSubmit={(e) => void handleCreate(e)}
          className="space-y-3 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3.5"
        >
          <h4 className="text-sm font-semibold text-admin-gray-900">Hold seats for a group</h4>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-admin-gray-700">Group or organization</span>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="College, company, or group name"
              className="min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
            />
          </label>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-admin-gray-700">Seats</span>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                value={seatsInput}
                onChange={(e) => setSeatsInput(e.target.value)}
                placeholder="e.g. 40"
                className="min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white px-3 text-base tabular-nums text-admin-gray-900"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-admin-gray-700">Hold until</span>
              <input
                type="datetime-local"
                value={expiresInput}
                onChange={(e) => setExpiresInput(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-admin-gray-700">Note (optional)</span>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Contact or approval note"
              className="min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
            />
          </label>

          <button
            type="submit"
            disabled={busy}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50 sm:w-auto"
          >
            Hold seats
          </button>
        </form>
      )}
    </section>
  );
}
