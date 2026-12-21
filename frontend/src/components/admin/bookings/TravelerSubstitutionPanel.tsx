import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  listSubstitutions,
  substituteTraveler,
  type TravelerSubstitution,
} from '../../../services/substitutionsApi';
import type { AdminBookingSummary } from '../../../types/admin';
import { formatDateTimeIst } from '../../../utils/batchLifecycle';
import { isRosterStale } from '../../../utils/rosterRevision';

interface TravelerSubstitutionPanelProps {
  booking: AdminBookingSummary;
  getToken: () => Promise<string | null>;
  onBookingUpdated: (booking: AdminBookingSummary) => void;
  /** Asks the drawer to fetch the latest booking after a stale swap. */
  onReloadBooking: () => Promise<void>;
}

const INPUT =
  'min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900';

/**
 * Swap one traveller for a new person. The old person's waiver, ID photo and links stay
 * with them; the new person starts with nothing signed or checked.
 */
export function TravelerSubstitutionPanel({
  booking,
  getToken,
  onBookingUpdated,
  onReloadBooking,
}: TravelerSubstitutionPanelProps) {
  const [swappingId, setSwappingId] = useState<string | null>(null);
  const [baseRevision, setBaseRevision] = useState(0);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [history, setHistory] = useState<TravelerSubstitution[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await getToken();
        if (!token || controller.signal.aborted) return;
        const rows = await listSubstitutions(token, booking.id, controller.signal);
        if (!controller.signal.aborted && Array.isArray(rows)) setHistory(rows);
      } catch {
        // History is extra context; the swap itself still works without it.
      }
    })();
    return () => controller.abort();
  }, [booking.id, booking.rosterRevision, getToken]);

  const open = (travelerId: string) => {
    setSwappingId(travelerId);
    // Captured when the form opens, so a swap based on an old view is refused.
    setBaseRevision(booking.rosterRevision ?? 0);
    setFullName('');
    setPhone('');
    setReason('');
    setError(null);
    setStale(false);
    setMessage(null);
  };

  const submit = async (event: FormEvent, oldName: string) => {
    event.preventDefault();
    if (!swappingId || inFlight.current) return;
    if (fullName.trim().length < 2) {
      setError('Enter the new traveller’s full name.');
      return;
    }
    if (reason.trim().length < 3) {
      setError('Enter a reason (at least 3 characters).');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const updated = await substituteTraveler(token, booking.id, swappingId, {
        fullName: fullName.trim(),
        phone: phone.trim() || null,
        reason: reason.trim(),
        expectedRosterRevision: baseRevision,
      });
      setSwappingId(null);
      setMessage(`${fullName.trim()} now has ${oldName}’s seat. Ask them to sign the waiver.`);
      onBookingUpdated(updated);
    } catch (err) {
      setStale(isRosterStale(err));
      setError(err instanceof Error ? err.message : 'Could not swap the traveller.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const reload = async () => {
    setBusy(true);
    try {
      await onReloadBooking();
      setSwappingId(null);
      setStale(false);
      setError(null);
    } catch {
      setError('Could not reload. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const travelers = booking.travelers ?? [];
  if (travelers.length === 0 && history.length === 0) return null;

  return (
    <section aria-labelledby="swap-heading" className="studio-card space-y-3">
      <div>
        <h3 id="swap-heading" className="text-sm font-semibold text-admin-gray-900">
          Swap a traveller
        </h3>
        <p className="text-xs text-admin-gray-600">
          The new person starts fresh: they sign their own waiver and add their own ID.
        </p>
      </div>

      {message && (
        <p role="status" className="text-sm font-medium text-admin-green-800">
          {message}
        </p>
      )}

      <ul className="space-y-2">
        {travelers.map((t) => {
          const locked = Boolean(t.checkedInAt || t.noShowAt);
          return (
            <li key={t.id} className="rounded-xl border border-admin-gray-200 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-admin-gray-900">{t.fullName}</span>
                {swappingId !== t.id && (
                  <button
                    type="button"
                    disabled={busy || locked}
                    onClick={() => open(t.id)}
                    aria-label={`Swap ${t.fullName}`}
                    className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-gray-900 disabled:opacity-50"
                  >
                    {locked ? 'Checked in' : 'Swap person'}
                  </button>
                )}
              </div>
              {swappingId === t.id && (
                <form onSubmit={(e) => void submit(e, t.fullName)} className="mt-3 space-y-2">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-admin-gray-700">New traveller’s full name</span>
                    <input
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className={INPUT}
                      autoComplete="off"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-admin-gray-700">Phone (optional)</span>
                    <input
                      type="tel"
                      inputMode="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className={INPUT}
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-admin-gray-700">Reason</span>
                    <input
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="e.g. original traveller fell ill"
                      className={INPUT}
                    />
                  </label>
                  {error && (
                    <p role="alert" className="text-sm text-rose-800">
                      {error}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {stale ? (
                      <button
                        type="button"
                        onClick={() => void reload()}
                        disabled={busy}
                        className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-900 disabled:opacity-50"
                      >
                        Reload latest
                      </button>
                    ) : (
                      <button
                        type="submit"
                        disabled={busy}
                        className="min-h-[44px] rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white disabled:opacity-50"
                      >
                        {busy ? 'Swapping…' : `Give ${t.fullName}’s seat`}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSwappingId(null)}
                      className="min-h-[44px] rounded-xl border border-admin-gray-200 px-4 text-sm font-semibold text-admin-gray-700"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </li>
          );
        })}
      </ul>

      {history.length > 0 && (
        <div className="space-y-1">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-admin-gray-600">
            Past swaps
          </h4>
          <ul className="space-y-1 text-sm text-admin-gray-700">
            {history.map((h) => (
              <li key={h.id}>
                {h.oldName} → {h.newName} · {h.reason} · {formatDateTimeIst(h.createdAt)}
                {h.adminName ? ` · ${h.adminName}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
