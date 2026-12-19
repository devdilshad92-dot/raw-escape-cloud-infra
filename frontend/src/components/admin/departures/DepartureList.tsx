import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { DepartureSummaryResponse, DepartureView } from '../../../types/departures';
import { todayIst } from '../../../utils/batchLifecycle';
import { formatInr } from '../../../utils/tripPackages';
import {
  ADMIN_TABLE_TH,
  ADMIN_TABLE_THEAD_ROW,
  RT_TABLE,
  RT_TBODY,
  RT_TD,
  RT_TD_ACTIONS,
  RT_TD_TITLE,
  RT_THEAD,
  RT_TR,
  RT_WRAP,
} from '../AdminFormPrimitives';

interface DepartureListProps {
  departures: DepartureSummaryResponse[];
  view: DepartureView;
  onViewChange: (view: DepartureView) => void;
  onOpenBatch: (batchId: string) => void;
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
}

function formatDateRange(startDate: string, endDate: string): string {
  const fmt = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' });
  const s = new Date(`${startDate}T00:00:00`);
  const e = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) {
    return `${startDate} – ${endDate}`;
  }
  return startDate === endDate ? fmt.format(s) : `${fmt.format(s)} – ${fmt.format(e)}`;
}

function daysLabel(startDate: string, endDate: string): string {
  const today = todayIst();
  const msPerDay = 86_400_000;
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  const todayMs = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(startMs) || Number.isNaN(todayMs)) return '';
  const diff = Math.round((startMs - todayMs) / msPerDay);
  if (diff > 1) return `in ${diff} days`;
  if (diff === 1) return 'in 1 day';
  if (diff === 0) return 'today';
  if (!Number.isNaN(endMs) && todayMs <= endMs) return 'in progress';
  const ago = Math.abs(diff);
  return ago === 1 ? '1 day ago' : `${ago} days ago`;
}

export function DepartureList({
  departures,
  view,
  onViewChange,
  onOpenBatch,
  isLoading,
  error,
  onRetry,
}: DepartureListProps) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Departure timeframe"
          className="inline-flex rounded-full border border-admin-gray-200 bg-white p-1"
        >
          {(['upcoming', 'past'] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={view === option}
              onClick={() => onViewChange(option)}
              className={`min-h-[44px] rounded-full px-4 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600 ${
                view === option
                  ? 'bg-admin-green-700 text-white'
                  : 'text-admin-gray-600 hover:text-admin-gray-900'
              }`}
            >
              {option === 'upcoming' ? 'Upcoming' : 'Past'}
            </button>
          ))}
        </div>
        {!isLoading && !error && (
          <p className="font-mono text-xs text-admin-gray-500 tabular-nums">
            {departures.length} {departures.length === 1 ? 'departure' : 'departures'}
          </p>
        )}
      </div>

      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="Loading departures"
          className="h-48 rounded-2xl border border-admin-gray-200 bg-white animate-pulse"
        />
      ) : error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-error-container bg-error-container/30 p-4 text-sm text-danger-ink"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={onRetry}
            className="min-h-[44px] rounded-lg border border-danger-ink/30 bg-white px-4 text-sm font-semibold text-danger-ink hover:bg-admin-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
          >
            Retry
          </button>
        </div>
      ) : departures.length === 0 ? (
        <div className="studio-card text-center py-10">
          <p className="text-sm text-admin-gray-600">
            {view === 'upcoming' ? 'No upcoming departures scheduled.' : 'No past departures found.'}
          </p>
        </div>
      ) : (
        <div className={RT_WRAP}>
          <table className={RT_TABLE}>
            <thead className={RT_THEAD}>
              <tr className={ADMIN_TABLE_THEAD_ROW}>
                <th className={ADMIN_TABLE_TH}>Trip</th>
                <th className={ADMIN_TABLE_TH}>Dates</th>
                <th className={ADMIN_TABLE_TH}>Seats</th>
                <th className={ADMIN_TABLE_TH}>Balance due</th>
                <th className={ADMIN_TABLE_TH}>Leader</th>
                <th className={ADMIN_TABLE_TH}>Readiness</th>
                <th className={`${ADMIN_TABLE_TH} text-right`}>Action</th>
              </tr>
            </thead>
            <tbody className={RT_TBODY}>
              {departures.map((dep) => {
                const openPreview = dep.openChecks.slice(0, 2);
                const when = daysLabel(dep.startDate, dep.endDate);
                return (
                  <tr key={dep.batchId} className={RT_TR}>
                    <td className={RT_TD_TITLE}>
                      <div className="font-semibold text-admin-gray-900">{dep.tripTitle}</div>
                      <div className="font-mono text-xs text-admin-gray-500">{dep.batchCode}</div>
                    </td>
                    <td data-label="Dates" className={RT_TD}>
                      <div className="text-sm text-admin-gray-900 tabular-nums">
                        {formatDateRange(dep.startDate, dep.endDate)}
                      </div>
                      {when && (
                        <div className="font-mono text-xs text-admin-gray-500 tabular-nums">{when}</div>
                      )}
                    </td>
                    <td data-label="Seats" className={RT_TD}>
                      <span className="font-mono text-sm text-admin-gray-900 tabular-nums">
                        {dep.bookedSeats}/{dep.totalSeats}
                      </span>
                    </td>
                    <td data-label="Balance due" className={RT_TD}>
                      <span
                        className={`font-mono text-sm tabular-nums ${
                          dep.balanceDueInr > 0 ? 'font-semibold text-warning' : 'text-admin-gray-500'
                        }`}
                      >
                        {formatInr(dep.balanceDueInr)}
                      </span>
                    </td>
                    <td data-label="Leader" className={RT_TD}>
                      {dep.coordinatorName ? (
                        <span className="text-sm text-admin-gray-900">{dep.coordinatorName}</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-warning-container px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-warning">
                          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                          Unassigned
                        </span>
                      )}
                    </td>
                    <td data-label="Readiness" className={RT_TD}>
                      <div className="flex flex-col gap-1.5 min-w-[150px] md:items-start items-end">
                        <div className="flex items-center gap-2">
                          {dep.blocked ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-error-container px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-danger-ink">
                              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                              Not ready
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-admin-green-100 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-admin-green-700">
                              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                              Ready
                            </span>
                          )}
                          <span className="font-mono text-xs text-admin-gray-700 tabular-nums">
                            {dep.readinessPercent}%
                          </span>
                        </div>
                        <div
                          className="h-1.5 w-full max-w-[160px] overflow-hidden rounded-full bg-admin-gray-200"
                          role="progressbar"
                          aria-valuenow={dep.readinessPercent}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-label={`${dep.tripTitle} readiness`}
                        >
                          <div
                            className={`h-full rounded-full ${
                              dep.blocked ? 'bg-[#C65B4E]' : 'bg-admin-green-600'
                            }`}
                            style={{ width: `${Math.min(100, Math.max(0, dep.readinessPercent))}%` }}
                          />
                        </div>
                        {openPreview.length > 0 && (
                          <p className="text-xs text-admin-gray-500">
                            Open: {openPreview.join(', ')}
                            {dep.openChecks.length > 2 ? ` +${dep.openChecks.length - 2}` : ''}
                          </p>
                        )}
                      </div>
                    </td>
                    <td className={RT_TD_ACTIONS}>
                      <button
                        type="button"
                        onClick={() => onOpenBatch(dep.batchId)}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-800 hover:border-admin-green-700 hover:text-admin-green-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
                      >
                        Open
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
