import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { ApiError } from '../../../services/apiError';
import { fetchBrochureAnalytics } from '../../../services/brochureAnalyticsApi';
import type { AdminTrip } from '../../../types/admin';
import { BROCHURE_TEMPLATES, templateTheme } from '../../../types/brochure';
import type {
  BrochureAnalyticsResponse,
  BrochureDownloadSource,
} from '../../../types/brochureAnalytics';
import { presetRange } from '../../../utils/analyticsLabels';
import { formatIsoDate } from '../../../utils/batchLifecycle';
import { SimpleBarSvgChart } from '../analytics/AnalyticsSection';

interface BrochureAnalyticsPanelProps {
  active?: boolean;
  trips: AdminTrip[];
  getToken: () => Promise<string | null>;
}

const MEASUREMENT_NOTE =
  'Counts successful PDF downloads served by the website. Repeat downloads from the same browser within 5 minutes, admin previews and Studio exports are not counted. These are downloads, not unique people.';

const PLACEMENT_NOTE =
  'Placement affects choice: the featured edition gets the most prominent button.';

const SOURCE_LABELS: Record<BrochureDownloadSource, string> = {
  featured: 'Featured card',
  alternative: 'Alternatives',
  expanded: 'View all',
  selector: 'Style selector',
  direct: 'Direct link',
};

const SOURCE_ORDER: BrochureDownloadSource[] = [
  'featured',
  'alternative',
  'expanded',
  'selector',
  'direct',
];

function periodDays(dateFrom: string, dateTo: string): number {
  const from = new Date(`${dateFrom}T00:00:00Z`).getTime();
  const to = new Date(`${dateTo}T00:00:00Z`).getTime();
  if (Number.isNaN(from) || Number.isNaN(to) || to < from) return 30;
  return Math.round((to - from) / 86_400_000) + 1;
}

function compareInWords(current: number, previous: number, days: number): string {
  const label = days === 1 ? '1 day' : `${days} days`;
  if (previous <= 0) return 'no earlier data';
  if (current === previous) return `same as the previous ${label}`;
  const pct = Math.round((Math.abs(current - previous) / previous) * 100);
  if (current > previous) return `${pct}% more than the previous ${label}`;
  return `${pct}% fewer than the previous ${label}`;
}

function shortDayLabel(isoDay: string): string {
  const parsed = new Date(`${isoDay}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return isoDay;
  return parsed.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' });
}

function editionName(edition: string, label?: string | null): string {
  if (label) return label;
  if (edition === 'TRIP_DESIGN') return 'Trip design (default)';
  const found = BROCHURE_TEMPLATES.find((t) => templateTheme(t.key) === edition);
  return found ? found.label : edition;
}

/** Brochure Studio › Analytics tab: privacy-preserving public PDF download counts. */
export function BrochureAnalyticsPanel({ trips, getToken, active = true }: BrochureAnalyticsPanelProps) {
  const initialRange = presetRange(30);
  const [dateFrom, setDateFrom] = useState(initialRange.from);
  const [dateTo, setDateTo] = useState(initialRange.to);
  const [presetDays, setPresetDays] = useState<number | null>(30);
  const [tripId, setTripId] = useState('');
  const [edition, setEdition] = useState('');

  const [data, setData] = useState<BrochureAnalyticsResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAnalytics = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Your session expired. Please sign in again.');
        const res = await fetchBrochureAnalytics(
          token,
          {
            dateFrom,
            dateTo,
            ...(tripId ? { tripId } : {}),
            ...(edition ? { edition } : {}),
          },
          signal,
        );
        if (signal?.aborted) return;
        setData(res);
      } catch (err) {
        if (signal?.aborted) return;
        setData(null);
        setError(err instanceof ApiError ? err.message : 'Unable to load brochure analytics.');
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [getToken, dateFrom, dateTo, tripId, edition],
  );

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void loadAnalytics(controller.signal);
    return () => controller.abort();
  }, [active, loadAnalytics]);

  const applyPreset = (days: number) => {
    const next = presetRange(days);
    setPresetDays(days);
    setDateFrom(next.from);
    setDateTo(next.to);
  };

  const days = data ? periodDays(data.dateFrom, data.dateTo) : periodDays(dateFrom, dateTo);
  const topEdition = data?.byEdition[0] ?? null;
  const topTrip = data?.byTrip[0] ?? null;
  const maxEditionDownloads = Math.max(1, ...(data?.byEdition.map((row) => row.downloads) ?? [0]));
  const sourceCounts = new Map<string, number>(
    (data?.bySource ?? []).map((row) => [row.source, row.downloads]),
  );
  const maxSourceDownloads = Math.max(1, ...Array.from(sourceCounts.values(), (v) => v));

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border border-admin-gray-200 bg-white p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="font-headline text-title-md text-admin-gray-900">
              Brochure downloads
            </h3>
            <p className="mt-1 font-body text-body-sm text-admin-gray-600">{MEASUREMENT_NOTE}</p>
          </div>
          <button
            type="button"
            onClick={() => void loadAnalytics()}
            disabled={isLoading}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl border border-admin-gray-200 bg-white px-3 text-sm font-medium text-admin-gray-800 hover:bg-admin-gray-100 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700"
          >
            <RefreshCw className="h-4 w-4" aria-hidden />
            Refresh
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {[7, 30, 90].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => applyPreset(d)}
              aria-pressed={presetDays === d}
              className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-sm font-medium text-admin-gray-700 hover:bg-admin-gray-100 aria-pressed:border-admin-green-700 aria-pressed:bg-admin-green-50 aria-pressed:text-admin-green-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700"
            >
              Last {d} days
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-700">
            From (IST)
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                if (!e.target.value) return;
                setPresetDays(null);
                setDateFrom(e.target.value);
              }}
              className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-700">
            To (IST)
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                if (!e.target.value) return;
                setPresetDays(null);
                setDateTo(e.target.value);
              }}
              className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-700">
            Trip
            <select
              value={tripId}
              onChange={(e) => setTripId(e.target.value)}
              className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700"
            >
              <option value="">All trips</option>
              {trips.map((trip) => (
                <option key={trip.id} value={trip.id}>
                  {trip.title}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-700">
            Edition
            <select
              value={edition}
              onChange={(e) => setEdition(e.target.value)}
              className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700"
            >
              <option value="">All editions</option>
              <option value="TRIP_DESIGN">Trip design (default)</option>
              {BROCHURE_TEMPLATES.map((tpl) => {
                const value = templateTheme(tpl.key);
                return (
                  <option key={value} value={value}>
                    {tpl.label}
                  </option>
                );
              })}
            </select>
          </label>
        </div>
      </div>

      {isLoading ? (
        <div
          aria-busy="true"
          className="rounded-xl border border-admin-gray-200 bg-white flex min-h-[160px] items-center justify-center text-sm text-admin-gray-500"
        >
          Loading brochure analytics…
        </div>
      ) : error ? (
        <div
          role="alert"
          className="rounded-xl border border-error/30 bg-error-container p-4 flex flex-col items-start gap-3"
        >
          <p className="text-sm text-error">{error}</p>
          <button
            type="button"
            onClick={() => void loadAnalytics()}
            className="min-h-[44px] rounded-xl bg-admin-green-700 px-4 text-sm font-medium text-white hover:bg-admin-green-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700"
          >
            Retry
          </button>
        </div>
      ) : data && data.total === 0 ? (
        <div className="rounded-xl border border-dashed border-admin-gray-300 bg-white p-8 text-center">
          <p className="font-body text-body-md text-admin-gray-700">
            No brochure downloads in this period yet.
          </p>
          <p className="mt-1 font-body text-body-sm text-admin-gray-500">
            Showing {formatIsoDate(data.dateFrom)} to {formatIsoDate(data.dateTo)} (IST).
          </p>
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-admin-gray-200 bg-white p-4 flex flex-col gap-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-admin-gray-500">
                PDF downloads
              </span>
              <span className="text-2xl font-semibold tabular-nums text-admin-gray-900">
                {data.total.toLocaleString('en-IN')}
              </span>
              <span className="text-xs text-admin-gray-600">
                {compareInWords(data.total, data.previousTotal, days)}
              </span>
            </div>

            <div className="rounded-xl border border-admin-gray-200 bg-white p-4 flex flex-col gap-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-admin-gray-500">
                Top edition
              </span>
              <span className="truncate text-lg font-semibold text-admin-gray-900">
                {topEdition ? editionName(topEdition.edition, topEdition.label) : '—'}
              </span>
              <span className="text-xs text-admin-gray-600 tabular-nums">
                {topEdition
                  ? `${topEdition.downloads.toLocaleString('en-IN')} (${topEdition.share.toFixed(1)}%)`
                  : 'No data'}
              </span>
            </div>

            <div className="rounded-xl border border-admin-gray-200 bg-white p-4 flex flex-col gap-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-admin-gray-500">
                Top trip
              </span>
              <span className="truncate text-lg font-semibold text-admin-gray-900">
                {topTrip ? topTrip.title : '—'}
              </span>
              <span className="text-xs text-admin-gray-600 tabular-nums">
                {topTrip
                  ? `${topTrip.downloads.toLocaleString('en-IN')} download${topTrip.downloads === 1 ? '' : 's'}`
                  : 'No data'}
              </span>
            </div>
          </div>

          {/* Cap the width so the scaled SVG text stays readable on wide screens. */}
          <div className="w-full max-w-3xl">
            <SimpleBarSvgChart
              title="Downloads by day"
              yAxisLabel="Downloads"
              summaryText={`${data.total.toLocaleString('en-IN')} downloads from ${formatIsoDate(data.dateFrom)} to ${formatIsoDate(data.dateTo)} (IST).`}
              data={data.daily.map((point) => ({
                label: shortDayLabel(point.day),
                value: point.downloads,
                displayValue: `${point.downloads.toLocaleString('en-IN')} download${point.downloads === 1 ? '' : 's'}`,
              }))}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section className="rounded-xl border border-admin-gray-200 bg-white p-4 flex flex-col gap-3">
              <h4 className="font-headline text-lg text-admin-gray-900">Edition performance</h4>
              <ul className="flex flex-col gap-3">
                {data.byEdition.map((row) => (
                  <li key={row.edition} className="flex flex-col gap-1">
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="font-medium text-admin-gray-900 truncate">
                        {editionName(row.edition, row.label)}
                      </span>
                      <span className="shrink-0 font-mono text-xs text-admin-gray-600 tabular-nums">
                        {row.downloads.toLocaleString('en-IN')} ({row.share.toFixed(1)}%)
                      </span>
                    </div>
                    <div
                      aria-hidden="true"
                      className="h-2.5 w-full overflow-hidden rounded-full bg-admin-gray-100"
                    >
                      <div
                        className="h-full rounded-full bg-admin-green-700"
                        style={{ width: `${Math.max(2, (row.downloads / maxEditionDownloads) * 100)}%` }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            <section className="rounded-xl border border-admin-gray-200 bg-white p-4 flex flex-col gap-3">
              <div>
                <h4 className="font-headline text-lg text-admin-gray-900">
                  Downloads by placement
                </h4>
                <p className="mt-1 font-body text-body-sm text-admin-gray-600">{PLACEMENT_NOTE}</p>
              </div>
              <ul className="flex flex-col gap-3">
                {SOURCE_ORDER.map((source) => {
                  const count = sourceCounts.get(source) ?? 0;
                  return (
                    <li key={source} className="flex flex-col gap-1">
                      <div className="flex items-baseline justify-between gap-2 text-sm">
                        <span className="font-medium text-admin-gray-900">
                          {SOURCE_LABELS[source]}
                        </span>
                        <span className="shrink-0 font-mono text-xs text-admin-gray-600 tabular-nums">
                          {count.toLocaleString('en-IN')}
                        </span>
                      </div>
                      <div
                        aria-hidden="true"
                        className="h-2.5 w-full overflow-hidden rounded-full bg-admin-gray-100"
                      >
                        <div
                          className="h-full rounded-full bg-champagne"
                          style={{
                            width: count > 0 ? `${Math.max(2, (count / maxSourceDownloads) * 100)}%` : '0%',
                          }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>

          <section className="rounded-xl border border-admin-gray-200 bg-white p-4 flex flex-col gap-3">
            <h4 className="font-headline text-lg text-admin-gray-900">Top trips</h4>
            {data.byTrip.length === 0 ? (
              <p className="text-sm text-admin-gray-500">No trip downloads recorded.</p>
            ) : (
              <ul className="divide-y divide-admin-gray-100">
                {data.byTrip.map((trip) => (
                  <li
                    key={trip.tripId}
                    className="flex items-center justify-between gap-3 py-2.5 text-sm"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-admin-gray-900">{trip.title}</p>
                      <p className="truncate font-mono text-xs text-admin-gray-500">{trip.slug}</p>
                    </div>
                    <span className="shrink-0 font-mono text-sm font-semibold text-admin-gray-900 tabular-nums">
                      {trip.downloads.toLocaleString('en-IN')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
