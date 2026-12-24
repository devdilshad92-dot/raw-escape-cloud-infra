import { useEffect, useRef, useState, type FormEvent } from 'react';
import { fetchBookingByReference, saveCustomerRoster } from '../../services/bookingApi';
import { isRosterStale, ROSTER_RELOAD_FAILED } from '../../utils/rosterRevision';
import { TravelerIdPhotoUpload } from './TravelerIdPhotoUpload';
import type { BookingReservation, IdProofType } from '../../types/booking';

const ID_PROOF_TYPES: IdProofType[] = ['Aadhaar', 'PAN', 'Driving License'];
const MASK = '•';

interface RosterRow {
  travelerId: string | null;
  fullName: string;
  dob: string;
  idProofType: IdProofType | '';
  idProofNumber: string;
  permitTaken: boolean;
}

function rowsFromBooking(booking: BookingReservation): RosterRow[] {
  return booking.travelers.map((t) => ({
    travelerId: t.id,
    fullName: t.fullName,
    dob: t.dob ?? '',
    idProofType: (ID_PROOF_TYPES as string[]).includes(t.idProofType ?? '')
      ? (t.idProofType as IdProofType)
      : '',
    idProofNumber: t.idProofNumber ?? '',
    permitTaken: Boolean(t.forestPermitTaken),
  }));
}

const INPUT =
  'min-h-[48px] w-full rounded-xl border border-outline-variant bg-white px-3 text-base text-on-surface focus:border-secondary focus:outline-none focus:ring-2 focus:ring-secondary/30';

interface CustomerRosterCardProps {
  booking: BookingReservation;
  shareToken: string;
  onUpdated: (booking: BookingReservation) => void;
}

/**
 * Group roster self-fill on the booking share link: names, DOB and ID proof for up to the
 * booked seat count. Saved ID numbers come back masked; leaving a masked number untouched
 * keeps it. Forest permit status is shown read-only.
 */
export function CustomerRosterCard({ booking, shareToken, onUpdated }: CustomerRosterCardProps) {
  const [rows, setRowsState] = useState<RosterRow[]>(() => rowsFromBooking(booking));
  // The revision the editable rows were built from: sent back so a stale form is refused.
  const [baseRevision, setBaseRevision] = useState<number>(booking.rosterRevision ?? 0);
  const [stale, setStale] = useState(false);
  const [reloading, setReloading] = useState(false);
  const dirtyRef = useRef(false);
  const setRows: typeof setRowsState = (next) => {
    dirtyRef.current = true;
    setRowsState(next);
  };
  const rebuild = (next: BookingReservation) => {
    dirtyRef.current = false;
    setRowsState(rowsFromBooking(next));
    setBaseRevision(next.rosterRevision ?? 0);
  };
  // Another card on this page saved (for example the safety profile): follow it when
  // nothing has been typed here, so this form does not go stale for no reason.
  useEffect(() => {
    if (!dirtyRef.current && !stale) {
      setRowsState(rowsFromBooking(booking));
      setBaseRevision(booking.rosterRevision ?? 0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booking.rosterRevision]);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const requiresPermit = Boolean(booking.batch?.requiresPermit);
  const [photoIds, setPhotoIds] = useState<Set<string>>(
    () => new Set(booking.travelers.filter((t) => t.idPhotoUploaded).map((t) => t.id)),
  );
  const today = new Date().toISOString().slice(0, 10);

  const update = (idx: number, patch: Partial<RosterRow>) => {
    setSaved(false);
    setRows((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const filled = rows.filter((r) => r.travelerId || r.fullName.trim());
    if (filled.some((r) => r.fullName.trim().length < 2)) {
      setError('Each traveller needs a full name.');
      return;
    }
    if (filled.some((r) => !r.travelerId && r.idProofNumber.includes(MASK))) {
      setError('Enter the full ID number for new travellers.');
      return;
    }
    setIsSaving(true);
    try {
      const updated = await saveCustomerRoster(
        booking.publicReference,
        filled.map((r) => ({
          travelerId: r.travelerId,
          fullName: r.fullName.trim(),
          dob: r.dob || null,
          idProofType: r.idProofType || null,
          idProofNumber: r.idProofNumber.trim() || null,
        })),
        shareToken,
        baseRevision,
      );
      rebuild(updated);
      setSaved(true);
      onUpdated(updated);
    } catch (err) {
      setStale(isRosterStale(err));
      setError(err instanceof Error ? err.message : 'Unable to save your group details.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleReload = async () => {
    setReloading(true);
    try {
      const fresh = await fetchBookingByReference(booking.publicReference, { token: shareToken });
      rebuild(fresh);
      setStale(false);
      setError(null);
      onUpdated(fresh);
    } catch {
      setError(ROSTER_RELOAD_FAILED);
    } finally {
      setReloading(false);
    }
  };

  const permitTaken = Boolean(booking.forestPermitTaken);

  return (
    <section
      aria-labelledby="customer-roster-heading"
      className="rounded-3xl border border-champagne/40 bg-white p-4 sm:p-6"
      data-testid="customer-roster-card"
    >
      <div className="flex flex-wrap items-start gap-2">
        <div className="mr-auto">
          <p className="text-xs font-semibold uppercase tracking-wide text-champagne-ink">Your group</p>
          <h2 id="customer-roster-heading" className="font-display text-xl font-semibold text-primary">
            Traveller details ({rows.length}/{booking.seatCount})
          </h2>
        </div>
        <span
          className={`rounded-full px-3 py-1 text-sm font-semibold ${
            permitTaken ? 'bg-secondary-container text-secondary' : 'bg-accent-container text-on-accent-container'
          }`}
        >
          Forest Permit: {permitTaken ? 'Taken ✓' : 'Pending'}
        </span>
      </div>
      <p className="mt-1 text-sm text-on-surface-variant">
        Needed for forest permits. ID numbers are hidden after saving.
        {requiresPermit && ' Save new travellers first, then add a clear photo of each ID.'}
      </p>

      <form onSubmit={handleSubmit} className="mt-4 space-y-3">
        {rows.map((row, idx) => (
          <fieldset key={row.travelerId ?? `new-${idx}`} className="space-y-2 rounded-2xl bg-[#FAF8F5] p-3">
            <legend className="sr-only">Traveller {idx + 1}</legend>
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-on-surface">Traveller {idx + 1}</p>
              {row.travelerId ? (
                <span className="text-xs text-on-surface-variant">
                  Permit {row.permitTaken ? 'taken ✓' : 'pending'}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                  className="min-h-[44px] px-2 text-sm font-semibold text-red-700"
                >
                  Remove
                </button>
              )}
            </div>
            <label className="block text-xs font-semibold text-on-surface-variant">
              Full Name
              <input
                className={`${INPUT} mt-1`}
                value={row.fullName}
                maxLength={150}
                autoComplete="name"
                onChange={(e) => update(idx, { fullName: e.target.value })}
                aria-label={`Traveller ${idx + 1} full name`}
              />
            </label>
            <label className="block text-xs font-semibold text-on-surface-variant">
              Date of Birth
              <input
                type="date"
                max={today}
                className={`${INPUT} mt-1`}
                value={row.dob}
                onChange={(e) => update(idx, { dob: e.target.value })}
                aria-label={`Traveller ${idx + 1} date of birth`}
              />
            </label>
            <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
              <label className="block text-xs font-semibold text-on-surface-variant">
                ID Proof Type
                <select
                  className={`${INPUT} mt-1`}
                  value={row.idProofType}
                  onChange={(e) => update(idx, { idProofType: e.target.value as IdProofType | '' })}
                  aria-label={`Traveller ${idx + 1} ID proof type`}
                >
                  <option value="">Select</option>
                  {ID_PROOF_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-semibold text-on-surface-variant">
                ID Number
                <input
                  className={`${INPUT} mt-1`}
                  value={row.idProofNumber}
                  maxLength={64}
                  autoComplete="off"
                  onFocus={() => row.idProofNumber.includes(MASK) && update(idx, { idProofNumber: '' })}
                  onBlur={() => {
                    // Leaving a cleared masked field blank restores "keep saved number".
                    const original = booking.travelers.find((t) => t.id === row.travelerId)?.idProofNumber;
                    if (!row.idProofNumber && original) update(idx, { idProofNumber: original });
                  }}
                  onChange={(e) => update(idx, { idProofNumber: e.target.value })}
                  aria-label={`Traveller ${idx + 1} ID number`}
                />
              </label>
            </div>
            {requiresPermit && row.travelerId && (
              <TravelerIdPhotoUpload
                bookingReference={booking.publicReference}
                travelerId={row.travelerId}
                travelerLabel={row.fullName || `Traveller ${idx + 1}`}
                shareToken={shareToken}
                uploaded={photoIds.has(row.travelerId)}
                onUploaded={() => {
                  const id = row.travelerId as string;
                  setPhotoIds((prev) => new Set(prev).add(id));
                }}
              />
            )}
          </fieldset>
        ))}

        {rows.length < booking.seatCount && (
          <button
            type="button"
            onClick={() =>
              setRows((prev) => [
                ...prev,
                { travelerId: null, fullName: '', dob: '', idProofType: '', idProofNumber: '', permitTaken: false },
              ])
            }
            className="min-h-[48px] w-full rounded-2xl border border-dashed border-outline text-base font-semibold text-secondary"
          >
            + Add traveller ({booking.seatCount - rows.length} seat{booking.seatCount - rows.length === 1 ? '' : 's'} left)
          </button>
        )}

        {error && (
          <p role="alert" className="text-sm font-medium text-red-700">
            {error}
          </p>
        )}
        {stale && (
          <button
            type="button"
            onClick={() => void handleReload()}
            disabled={reloading}
            className="min-h-[44px] rounded-full border border-primary px-4 text-sm font-semibold text-primary disabled:opacity-50"
          >
            Reload latest
          </button>
        )}
        {saved && !error && (
          <p role="status" className="text-sm font-medium text-secondary">
            Saved ✓ Thanks — your coordinator can see the details now.
          </p>
        )}
        <button
          type="submit"
          disabled={isSaving}
          className="min-h-[52px] w-full rounded-2xl bg-primary px-4 text-base font-semibold text-on-primary disabled:opacity-60"
        >
          {isSaving ? 'Saving…' : 'Save group details'}
        </button>
      </form>
    </section>
  );
}
