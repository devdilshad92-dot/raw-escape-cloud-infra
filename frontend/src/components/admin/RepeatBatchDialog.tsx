import { CalendarPlus, Plus, Trash2, X } from 'lucide-react';
import { useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { repeatAdminBatches } from '../../services/productivityApi';
import type { AdminBatch } from '../../types/admin';
import { formatIsoDate, todayIst } from '../../utils/batchLifecycle';

interface RepeatBatchDialogProps {
  sourceBatch: AdminBatch;
  tripTitle: string;
  getToken: () => Promise<string | null>;
  onClose: () => void;
  onCreated: (created: AdminBatch[]) => void;
}

const MAX_REPEAT_DATES = 26;

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function defaultPrefix(batchCode: string): string {
  const stripped = batchCode.replace(/-\d{8}$/, '').trim().toUpperCase();
  return (stripped || 'BATCH').slice(0, 40);
}

export function RepeatBatchDialog({
  sourceBatch,
  tripTitle,
  getToken,
  onClose,
  onCreated,
}: RepeatBatchDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingId = useId();
  useFocusTrap(true, dialogRef, onClose);

  const today = todayIst();
  const tomorrow = addDaysIso(today, 1);
  const initialStart = addDaysIso(sourceBatch.startDate > today ? sourceBatch.startDate : today, 7);

  const [mode, setMode] = useState<'weekly' | 'pick'>('weekly');
  const [firstDate, setFirstDate] = useState(initialStart);
  const [weeklyCount, setWeeklyCount] = useState('4');
  const [pickedDates, setPickedDates] = useState<string[]>([initialStart]);
  const [dateToAdd, setDateToAdd] = useState(addDaysIso(initialStart, 7));
  const [codePrefix, setCodePrefix] = useState(() => defaultPrefix(sourceBatch.batchCode));
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const normalizedPrefix = codePrefix.trim().toUpperCase();

  const resolvedDates = useMemo(() => {
    if (mode === 'weekly') {
      if (!firstDate) return [];
      const count = Math.max(1, Math.min(MAX_REPEAT_DATES, Math.floor(Number(weeklyCount)) || 1));
      return Array.from({ length: count }, (_, idx) => addDaysIso(firstDate, idx * 7));
    }
    return Array.from(new Set(pickedDates.filter(Boolean))).sort().slice(0, MAX_REPEAT_DATES);
  }, [mode, firstDate, weeklyCount, pickedDates]);

  const previewCodes = useMemo(
    () =>
      resolvedDates.map((d) => ({
        date: d,
        code: `${normalizedPrefix || 'PREFIX'}-${d.replaceAll('-', '')}`,
      })),
    [resolvedDates, normalizedPrefix],
  );

  const handleAddPickedDate = () => {
    if (!dateToAdd) return;
    if (pickedDates.length >= MAX_REPEAT_DATES) return;
    if (!pickedDates.includes(dateToAdd)) {
      setPickedDates((prev) => [...prev, dateToAdd].sort());
    }
    setDateToAdd(addDaysIso(dateToAdd, 7));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (normalizedPrefix.length < 2 || normalizedPrefix.length > 40) {
      setError('Code prefix must be 2 to 40 characters.');
      return;
    }
    if (resolvedDates.length < 1 || resolvedDates.length > MAX_REPEAT_DATES) {
      setError(`Choose between 1 and ${MAX_REPEAT_DATES} dates.`);
      return;
    }
    setIsBusy(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const created = await repeatAdminBatches(token, {
        sourceBatchId: sourceBatch.id,
        startDates: resolvedDates,
        codePrefix: normalizedPrefix,
      });
      onCreated(created);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to repeat batch.');
    } finally {
      setIsBusy(false);
    }
  };

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-50 flex items-end justify-center bg-admin-gray-900/40 backdrop-blur-sm sm:items-center sm:p-4"
      role="presentation"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[100dvh] w-full flex-col overflow-hidden bg-white shadow-2xl sm:max-h-[90vh] sm:max-w-lg sm:rounded-2xl sm:border sm:border-admin-gray-200"
      >
        <header className="flex items-start justify-between gap-3 border-b border-admin-gray-200 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-admin-green-800">
              Repeat batch
            </p>
            <h2 id={headingId} className="font-admin-display text-lg font-semibold text-admin-gray-900">
              Clone {sourceBatch.batchCode}
            </h2>
            <p className="text-xs text-admin-gray-500">
              {tripTitle} · ₹{sourceBatch.priceInr.toLocaleString('en-IN')} · {sourceBatch.totalSeats}{' '}
              seats
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close repeat batch dialog"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-admin-gray-200 text-admin-gray-700 hover:bg-admin-gray-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-1 flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto p-4 space-y-4 sm:p-5">
            <div role="radiogroup" aria-label="Repeat schedule" className="grid grid-cols-2 gap-2">
              <button
                type="button"
                role="radio"
                aria-checked={mode === 'weekly'}
                onClick={() => setMode('weekly')}
                className={`min-h-[44px] rounded-xl border px-3 text-sm font-semibold ${
                  mode === 'weekly'
                    ? 'border-admin-green-700 bg-admin-green-700 text-white'
                    : 'border-admin-gray-300 bg-white text-admin-gray-800'
                }`}
              >
                Weekly
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={mode === 'pick'}
                onClick={() => setMode('pick')}
                className={`min-h-[44px] rounded-xl border px-3 text-sm font-semibold ${
                  mode === 'pick'
                    ? 'border-admin-green-700 bg-admin-green-700 text-white'
                    : 'border-admin-gray-300 bg-white text-admin-gray-800'
                }`}
              >
                Pick dates
              </button>
            </div>

            {mode === 'weekly' ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-semibold text-admin-gray-700">
                    First start date
                  </span>
                  <input
                    type="date"
                    required
                    min={tomorrow}
                    value={firstDate}
                    onChange={(e) => setFirstDate(e.target.value)}
                    className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base font-mono"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-semibold text-admin-gray-700">
                    Number of batches (1–{MAX_REPEAT_DATES})
                  </span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={MAX_REPEAT_DATES}
                    required
                    value={weeklyCount}
                    onChange={(e) => setWeeklyCount(e.target.value)}
                    className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base font-mono tabular-nums"
                  />
                </label>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex gap-2">
                  <input
                    type="date"
                    aria-label="Date to add"
                    min={tomorrow}
                    value={dateToAdd}
                    onChange={(e) => setDateToAdd(e.target.value)}
                    className="min-h-[44px] flex-1 rounded-xl border border-admin-gray-300 bg-white px-3 text-base font-mono"
                  />
                  <button
                    type="button"
                    disabled={pickedDates.length >= MAX_REPEAT_DATES}
                    onClick={handleAddPickedDate}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-admin-green-700 bg-white px-3 text-sm font-semibold text-admin-green-800 disabled:opacity-50"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>Add</span>
                  </button>
                </div>
                {pickedDates.length === 0 ? (
                  <p className="text-xs text-admin-gray-500">Add at least one date.</p>
                ) : (
                  <ul className="flex flex-wrap gap-2">
                    {pickedDates.map((d) => (
                      <li
                        key={d}
                        className="inline-flex items-center gap-1 rounded-full border border-admin-gray-200 bg-admin-gray-50 pl-3 pr-1 text-xs font-mono text-admin-gray-900"
                      >
                        <span>{formatIsoDate(d)}</span>
                        <button
                          type="button"
                          aria-label={`Remove date ${d}`}
                          onClick={() => setPickedDates((prev) => prev.filter((x) => x !== d))}
                          className="inline-flex h-11 w-11 items-center justify-center rounded-full text-admin-gray-500 hover:text-rose-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-admin-gray-700">Code prefix</span>
              <input
                type="text"
                required
                minLength={2}
                maxLength={40}
                value={codePrefix}
                onChange={(e) => setCodePrefix(e.target.value)}
                placeholder="e.g. NETRA"
                className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base font-mono uppercase"
              />
            </label>

            <div className="space-y-1.5">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-admin-gray-500">
                Preview of codes ({previewCodes.length})
              </p>
              <ul
                data-testid="repeat-codes-preview"
                className="max-h-40 overflow-y-auto divide-y divide-admin-gray-100 rounded-xl border border-admin-gray-200 bg-admin-gray-50 px-3"
              >
                {previewCodes.map((p) => (
                  <li key={p.code} className="flex items-center justify-between py-2 text-xs font-mono">
                    <span className="font-semibold text-admin-gray-900 break-all">{p.code}</span>
                    <span className="text-admin-gray-500 tabular-nums">{formatIsoDate(p.date)}</span>
                  </li>
                ))}
              </ul>
            </div>

            {error && (
              <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">
                {error}
              </p>
            )}
          </div>

          <footer className="flex gap-2 border-t border-admin-gray-200 bg-white px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-5">
            <button
              type="submit"
              disabled={isBusy || resolvedDates.length === 0 || normalizedPrefix.length < 2}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white disabled:opacity-50"
            >
              <CalendarPlus className="h-4 w-4" aria-hidden="true" />
              <span>
                {isBusy ? 'Creating…' : `Create ${resolvedDates.length} batch${resolvedDates.length === 1 ? '' : 'es'}`}
              </span>
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-800"
            >
              Cancel
            </button>
          </footer>
        </form>
      </div>
    </div>,
    document.body,
  );
}
