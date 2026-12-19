import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { setDepartureChecklistItem } from '../../../services/departuresApi';
import type { DepartureDetailResponse, ReadinessCheckResponse } from '../../../types/departures';

interface ReadinessChecklistProps {
  departure: DepartureDetailResponse;
  canToggleManual: boolean;
  getToken: () => Promise<string | null>;
  onUpdated: (detail: DepartureDetailResponse) => void;
  /** Opens the screen where an open check can be fixed. */
  onFix?: (fix: NonNullable<ReadinessCheckResponse['fix']>) => void;
}

export function ReadinessChecklist({
  departure,
  canToggleManual,
  getToken,
  onUpdated,
  onFix,
}: ReadinessChecklistProps) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const toggle = async (item: ReadinessCheckResponse) => {
    if (!canToggleManual || item.kind !== 'manual' || busyKey) return;
    setBusyKey(item.key);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired. Please sign in again.');
      const updated = await setDepartureChecklistItem(token, departure.batchId, item.key, !item.done);
      onUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update checklist item.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="studio-card flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {departure.blocked ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-error-container px-3 py-1 font-mono text-xs font-semibold uppercase text-danger-ink">
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              Not ready
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-admin-green-100 px-3 py-1 font-mono text-xs font-semibold uppercase text-admin-green-700">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              Ready
            </span>
          )}
          <span className="font-mono text-sm text-admin-gray-700 tabular-nums">
            {departure.readinessPercent}% complete
          </span>
        </div>
        {departure.blocked && (
          <p className="text-sm text-danger-ink">
            Mandatory checks are still open — this departure is marked Not ready.
          </p>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-error-container bg-error-container/30 px-4 py-3 text-sm text-danger-ink"
        >
          {error}
        </div>
      )}

      <ul className="flex flex-col gap-2">
        {departure.checks.map((item) => {
          const isManualEditable = item.kind === 'manual' && canToggleManual;
          const isBusy = busyKey === item.key;
          return (
            <li
              key={item.key}
              className="flex flex-col gap-2 rounded-2xl border border-admin-gray-200 bg-white p-4 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="flex items-start gap-3">
                {item.kind === 'manual' ? (
                  <label className="flex min-h-[44px] items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={item.done}
                      disabled={!isManualEditable || isBusy}
                      onChange={() => void toggle(item)}
                      className="mt-1 h-5 w-5 rounded border-admin-gray-300 text-admin-green-700 focus:ring-admin-green-600 disabled:opacity-60"
                    />
                    <span className="flex flex-col gap-0.5">
                      <span className="text-sm font-semibold text-admin-gray-900">
                        {item.label}
                        {item.mandatory && (
                          <span className="ml-2 rounded-full bg-admin-gold-50 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-admin-gold-800">
                            Mandatory
                          </span>
                        )}
                      </span>
                      {item.detail && <span className="text-xs text-admin-gray-600">{item.detail}</span>}
                    </span>
                  </label>
                ) : (
                  <div className="flex items-start gap-3 py-1">
                    {item.done ? (
                      <CheckCircle2
                        className="mt-0.5 h-5 w-5 shrink-0 text-admin-green-700"
                        aria-hidden="true"
                      />
                    ) : (
                      <AlertTriangle
                        className={`mt-0.5 h-5 w-5 shrink-0 ${
                          item.mandatory ? 'text-danger-ink' : 'text-warning'
                        }`}
                        aria-hidden="true"
                      />
                    )}
                    <div className="flex flex-col gap-0.5">
                      <span className="text-sm font-semibold text-admin-gray-900">
                        {item.label}
                        <span className="ml-2 rounded-full bg-admin-gray-100 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-admin-gray-600">
                          Auto
                        </span>
                        {item.mandatory && (
                          <span className="ml-1.5 rounded-full bg-admin-gold-50 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-admin-gold-800">
                            Mandatory
                          </span>
                        )}
                      </span>
                      {item.detail && <span className="text-xs text-admin-gray-600">{item.detail}</span>}
                    </div>
                  </div>
                )}
              </div>

              <div className="text-xs text-admin-gray-500 sm:text-right shrink-0">
                {item.done ? (
                  <>
                    <div className="font-medium text-admin-green-700">Done</div>
                    {item.doneByName && <div>{item.doneByName}</div>}
                    {item.doneAt && (
                      <div className="font-mono tabular-nums">
                        {new Date(item.doneAt).toLocaleString('en-IN')}
                      </div>
                    )}
                  </>
                ) : (
                  <span className="flex items-center justify-between gap-3 sm:flex-col sm:items-end sm:gap-1">
                    <span className={item.mandatory ? 'font-medium text-danger-ink' : ''}>
                      {isBusy ? 'Saving…' : 'Open'}
                    </span>
                    {onFix && item.fix && item.fix !== 'checklist' && (
                      <button
                        type="button"
                        aria-label={`Fix: ${item.label}`}
                        onClick={() => item.fix && onFix(item.fix)}
                        className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-green-800 hover:border-admin-green-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
                      >
                        Fix
                      </button>
                    )}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
