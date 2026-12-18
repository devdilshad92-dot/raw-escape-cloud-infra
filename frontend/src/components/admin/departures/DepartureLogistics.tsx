import { Phone } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { saveDepartureOperations } from '../../../services/departuresApi';
import type {
  BatchOperationsUpdateInput,
  DepartureDetailResponse,
  DepartureOperationsResponse,
} from '../../../types/departures';

interface DepartureLogisticsProps {
  departure: DepartureDetailResponse;
  canEdit: boolean;
  getToken: () => Promise<string | null>;
  onSaved: (detail: DepartureDetailResponse) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

interface DraftState {
  vehicleType: string;
  vehicleRegistration: string;
  driverName: string;
  driverPhone: string;
  stayName: string;
  stayContactName: string;
  stayContactPhone: string;
  reportingNote: string;
  minSeats: string;
}

function toDraft(ops: DepartureOperationsResponse): DraftState {
  return {
    vehicleType: ops.vehicleType ?? '',
    vehicleRegistration: ops.vehicleRegistration ?? '',
    driverName: ops.driverName ?? '',
    driverPhone: ops.driverPhone ?? '',
    stayName: ops.stayName ?? '',
    stayContactName: ops.stayContactName ?? '',
    stayContactPhone: ops.stayContactPhone ?? '',
    reportingNote: ops.reportingNote ?? '',
    minSeats: ops.minSeats != null ? String(ops.minSeats) : '',
  };
}

function isSameDraft(a: DraftState, b: DraftState): boolean {
  return (
    a.vehicleType === b.vehicleType &&
    a.vehicleRegistration === b.vehicleRegistration &&
    a.driverName === b.driverName &&
    a.driverPhone === b.driverPhone &&
    a.stayName === b.stayName &&
    a.stayContactName === b.stayContactName &&
    a.stayContactPhone === b.stayContactPhone &&
    a.reportingNote === b.reportingNote &&
    a.minSeats === b.minSeats
  );
}

const INPUT_CLASS =
  'min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-600/30';
const LABEL_CLASS = 'flex flex-col gap-1.5 text-sm font-semibold text-admin-gray-800';

function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, '')}`;
}

function ReadValue({ value }: { value: string | null | undefined }) {
  if (!value || !value.trim()) {
    return <span className="text-admin-gray-400 italic">Not added yet</span>;
  }
  return <span className="text-admin-gray-900">{value}</span>;
}

export function DepartureLogistics({
  departure,
  canEdit,
  getToken,
  onSaved,
  onDirtyChange,
}: DepartureLogisticsProps) {
  const [draft, setDraft] = useState<DraftState>(() => toDraft(departure.operations));
  const [baseline, setBaseline] = useState<DraftState>(() => toDraft(departure.operations));
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  const dirty = canEdit && !isSameDraft(draft, baseline);

  useEffect(() => {
    const next = toDraft(departure.operations);
    setDraft(next);
    setBaseline(next);
    // Only a saved change may replace the draft; a plain refetch must not wipe typed text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [departure.batchId, departure.operations.updatedAt]);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!dirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [dirty]);

  if (!canEdit) {
    const ops = departure.operations;
    return (
      <div className="studio-card flex flex-col gap-5">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
              Vehicle type
            </p>
            <p className="mt-1 text-sm">
              <ReadValue value={ops.vehicleType} />
            </p>
          </div>
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
              Registration
            </p>
            <p className="mt-1 font-mono text-sm">
              <ReadValue value={ops.vehicleRegistration} />
            </p>
          </div>
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
              Driver
            </p>
            <p className="mt-1 text-sm">
              <ReadValue value={ops.driverName} />
            </p>
            {ops.driverPhone && (
              <a
                href={telHref(ops.driverPhone)}
                className="mt-2 inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-green-700 hover:bg-admin-green-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
              >
                <Phone className="h-4 w-4" aria-hidden="true" />
                <span>{ops.driverPhone}</span>
              </a>
            )}
          </div>
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
              Stay
            </p>
            <p className="mt-1 text-sm">
              <ReadValue value={ops.stayName} />
            </p>
            {ops.stayContactName && (
              <p className="mt-0.5 text-sm text-admin-gray-700">{ops.stayContactName}</p>
            )}
            {ops.stayContactPhone && (
              <a
                href={telHref(ops.stayContactPhone)}
                className="mt-2 inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-green-700 hover:bg-admin-green-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
              >
                <Phone className="h-4 w-4" aria-hidden="true" />
                <span>{ops.stayContactPhone}</span>
              </a>
            )}
          </div>
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
              Minimum seats
            </p>
            <p className="mt-1 font-mono text-sm tabular-nums">
              {ops.effectiveMinSeats != null ? (
                ops.effectiveMinSeats
              ) : (
                <span className="font-sans text-admin-gray-400 italic">Not added yet</span>
              )}
            </p>
          </div>
          <div className="sm:col-span-2">
            <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
              Reporting note
            </p>
            <p className="mt-1 whitespace-pre-line text-sm">
              <ReadValue value={ops.reportingNote} />
            </p>
          </div>
        </div>
      </div>
    );
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedNotice(false);

    let minSeats: number | null = null;
    if (draft.minSeats.trim()) {
      const parsed = Number.parseInt(draft.minSeats.trim(), 10);
      if (Number.isNaN(parsed) || parsed < 1 || parsed > 500) {
        setError('Minimum seats must be between 1 and 500.');
        return;
      }
      minSeats = parsed;
    }

    const payload: BatchOperationsUpdateInput = {
      vehicleType: draft.vehicleType.trim() || null,
      vehicleRegistration: draft.vehicleRegistration.trim() || null,
      driverName: draft.driverName.trim() || null,
      driverPhone: draft.driverPhone.trim() || null,
      stayName: draft.stayName.trim() || null,
      stayContactName: draft.stayContactName.trim() || null,
      stayContactPhone: draft.stayContactPhone.trim() || null,
      reportingNote: draft.reportingNote.trim() || null,
      minSeats,
    };

    setIsSaving(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired. Please sign in again.');
      const updated = await saveDepartureOperations(token, departure.batchId, payload);
      const nextDraft = toDraft(updated.operations);
      setDraft(nextDraft);
      setBaseline(nextDraft);
      onSaved(updated);
      setSavedNotice(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save logistics.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="studio-card flex flex-col gap-5">
      {dirty && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900"
        >
          You have unsaved logistics changes.
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#FFDAD6] bg-[#FFDAD6]/30 px-4 py-2.5 text-sm text-[#93000A]"
        >
          {error}
        </div>
      )}
      {savedNotice && !dirty && (
        <div
          role="status"
          className="rounded-xl border border-admin-green-200 bg-admin-green-50 px-4 py-2.5 text-sm text-admin-green-800"
        >
          Logistics saved.
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className={LABEL_CLASS}>
          Vehicle type
          <input
            type="text"
            maxLength={60}
            value={draft.vehicleType}
            onChange={(e) => setDraft((d) => ({ ...d, vehicleType: e.target.value }))}
            placeholder="e.g. Tempo Traveller"
            className={INPUT_CLASS}
          />
        </label>
        <label className={LABEL_CLASS}>
          Vehicle registration
          <input
            type="text"
            maxLength={20}
            value={draft.vehicleRegistration}
            onChange={(e) => setDraft((d) => ({ ...d, vehicleRegistration: e.target.value }))}
            placeholder="e.g. KL 01 AB 1234"
            className={INPUT_CLASS}
          />
        </label>
        <label className={LABEL_CLASS}>
          Driver name
          <input
            type="text"
            maxLength={150}
            value={draft.driverName}
            onChange={(e) => setDraft((d) => ({ ...d, driverName: e.target.value }))}
            className={INPUT_CLASS}
          />
        </label>
        <label className={LABEL_CLASS}>
          Driver phone
          <input
            type="tel"
            maxLength={20}
            value={draft.driverPhone}
            onChange={(e) => setDraft((d) => ({ ...d, driverPhone: e.target.value }))}
            className={INPUT_CLASS}
          />
        </label>
        <label className={LABEL_CLASS}>
          Stay name
          <input
            type="text"
            maxLength={150}
            value={draft.stayName}
            onChange={(e) => setDraft((d) => ({ ...d, stayName: e.target.value }))}
            className={INPUT_CLASS}
          />
        </label>
        <label className={LABEL_CLASS}>
          Stay contact name
          <input
            type="text"
            maxLength={150}
            value={draft.stayContactName}
            onChange={(e) => setDraft((d) => ({ ...d, stayContactName: e.target.value }))}
            className={INPUT_CLASS}
          />
        </label>
        <label className={LABEL_CLASS}>
          Stay contact phone
          <input
            type="tel"
            maxLength={20}
            value={draft.stayContactPhone}
            onChange={(e) => setDraft((d) => ({ ...d, stayContactPhone: e.target.value }))}
            className={INPUT_CLASS}
          />
        </label>
        <label className={LABEL_CLASS}>
          Minimum seats
          <input
            type="number"
            min={1}
            max={500}
            value={draft.minSeats}
            onChange={(e) => setDraft((d) => ({ ...d, minSeats: e.target.value }))}
            placeholder={
              departure.operations.effectiveMinSeats != null
                ? `Default: ${departure.operations.effectiveMinSeats}`
                : 'Optional'
            }
            className={`${INPUT_CLASS} tabular-nums`}
          />
        </label>
        <label className={`${LABEL_CLASS} sm:col-span-2`}>
          Reporting note
          <textarea
            rows={3}
            value={draft.reportingNote}
            onChange={(e) => setDraft((d) => ({ ...d, reportingNote: e.target.value }))}
            placeholder="Meeting time, landmark, packing reminder…"
            className={`${INPUT_CLASS} py-2.5`}
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={isSaving || !dirty}
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-admin-green-700 px-6 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
        >
          {isSaving ? 'Saving…' : 'Save logistics'}
        </button>
        {dirty && (
          <button
            type="button"
            disabled={isSaving}
            onClick={() => {
              setDraft(baseline);
              setError(null);
            }}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-admin-gray-300 bg-white px-5 text-sm font-semibold text-admin-gray-700 hover:bg-admin-gray-50 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
          >
            Reset
          </button>
        )}
      </div>
    </form>
  );
}
