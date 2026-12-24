import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Download, RefreshCw, Save, Trash2 } from 'lucide-react';
import {
  createSavedReport,
  deleteSavedReport,
  exportAnalyticsXlsx,
  fetchAnalytics,
  fetchSavedReports,
} from '../../../services/analyticsAutomationApi';
import { ApiError } from '../../../services/apiError';
import type {
  AnalyticsCompare,
  AnalyticsResponse,
  SavedReport,
} from '../../../types/analyticsAutomation';
import {
  formatDeltaWords,
  formatMonthKey,
  formatPaiseInr,
  humanSourceLabel,
  presetRange,
} from '../../../utils/analyticsLabels';
import { formatIsoDate, todayIst } from '../../../utils/batchLifecycle';
import {
  ADMIN_TABLE_TD,
  ADMIN_TABLE_TH,
  ADMIN_TABLE_THEAD_ROW,
  ADMIN_TABLE_TR,
  ADMIN_TABLE_WRAP,
} from '../AdminFormPrimitives';
import { EnquiryToRevenuePanel } from './EnquiryToRevenuePanel';

// Tighter cells on phones so four short columns fit without sideways scrolling.
const CELL_TD = `${ADMIN_TABLE_TD} max-sm:!px-2`;
const CELL_TH = `${ADMIN_TABLE_TH} max-sm:!px-2 max-sm:!text-[10px] max-sm:!tracking-normal`;

interface SimpleBarSvgChartProps {
  title: string;
  yAxisLabel: string;
  summaryText: string;
  data: Array<{ label: string; value: number; displayValue: string }>;
  emptyLabel?: string;
}

export function SimpleBarSvgChart({
  title,
  yAxisLabel,
  summaryText,
  data,
  emptyLabel = 'No data in this period.',
}: SimpleBarSvgChartProps) {
  const [showTable, setShowTable] = useState(false);
  const titleId = useId();

  const maxVal = Math.max(1, ...data.map((d) => d.value));
  // Refunds can outweigh collections in a period, so bars may hang below the zero line.
  const minVal = Math.min(0, ...data.map((d) => d.value));
  const range = maxVal - minVal;
  // Drawn close to phone width: a wider drawing would shrink the labels below readable size.
  const chartWidth = 360;
  const chartHeight = 190;
  const padLeft = 46;
  const padBottom = 28;
  const padTop = 12;
  const plotW = chartWidth - padLeft - 12;
  const plotH = chartHeight - padTop - padBottom;
  const step = data.length > 0 ? plotW / data.length : plotW;
  const barW = Math.max(2, Math.min(28, step * 0.7));
  const labelStride = Math.max(1, Math.ceil(data.length / 5));
  const zeroY = padTop + (maxVal / range) * plotH;
  const axisNumber = (value: number) =>
    value.toLocaleString('en-IN', { notation: 'compact', maximumFractionDigits: 1 });

  return (
    <div className="studio-card flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col">
          <h3 className="font-headline text-lg text-admin-gray-900">{title}</h3>
          <p className="text-sm text-admin-gray-500">{summaryText}</p>
        </div>
        <button
          type="button"
          onClick={() => setShowTable((prev) => !prev)}
          className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-sm font-medium text-admin-gray-800 hover:bg-admin-gray-100"
        >
          {showTable ? 'Show chart' : 'Show table'}
        </button>
      </div>

      {data.length === 0 ? (
        <p className="py-6 text-center text-sm text-admin-gray-500">{emptyLabel}</p>
      ) : showTable ? (
        <div className={ADMIN_TABLE_WRAP}>
          <table className="w-full text-left text-sm">
            <thead>
              <tr className={ADMIN_TABLE_THEAD_ROW}>
                <th className={CELL_TH}>Period</th>
                <th className={`${CELL_TH} text-right`}>{yAxisLabel}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((row) => (
                <tr key={row.label} className={ADMIN_TABLE_TR}>
                  <td className={CELL_TD}>{row.label}</td>
                  <td className={`${CELL_TD} text-right tabular-nums`}>
                    {row.displayValue}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div>
          <svg
            viewBox={`0 0 ${chartWidth} ${chartHeight}`}
            className="h-auto w-full"
            role="img"
            aria-labelledby={titleId}
          >
            <title id={titleId}>
              {title}. {summaryText}
            </title>
            <line
              x1={padLeft}
              y1={padTop}
              x2={padLeft}
              y2={padTop + plotH}
              stroke="currentColor"
              className="text-admin-gray-400"
              strokeWidth="1"
            />
            <line
              x1={padLeft}
              y1={zeroY}
              x2={chartWidth - 12}
              y2={zeroY}
              stroke="currentColor"
              className="text-admin-gray-400"
              strokeWidth="1"
            />
            <text x={padLeft - 6} y={padTop + 10} textAnchor="end" fontSize="11" fill="currentColor" className="text-admin-gray-500">
              {axisNumber(maxVal)}
            </text>
            <text x={padLeft - 6} y={zeroY} textAnchor="end" fontSize="11" fill="currentColor" className="text-admin-gray-500">
              0
            </text>
            {minVal < 0 && (
              <text
                x={padLeft - 6}
                y={padTop + plotH}
                textAnchor="end"
                fontSize="11"
                fill="currentColor" className="text-admin-gray-500"
              >
                {axisNumber(minVal)}
              </text>
            )}
            {data.map((d, idx) => {
              const barH = (Math.abs(d.value) / range) * plotH;
              const x = padLeft + idx * step + (step - barW) / 2;
              const y = d.value >= 0 ? zeroY - barH : zeroY;
              return (
                <g key={`${d.label}-${idx}`}>
                  <rect
                    x={x}
                    y={y}
                    width={barW}
                    height={barH}
                    rx="2"
                    fill="currentColor"
                    className={d.value >= 0 ? 'text-admin-green-600' : 'text-amber-700'}
                  >
                    <title>
                      {d.label}: {d.displayValue}
                    </title>
                  </rect>
                  {idx % labelStride === 0 && (
                    <text
                      x={x + barW / 2}
                      y={chartHeight - 8}
                      textAnchor="middle"
                      fontSize="10"
                      fill="currentColor" className="text-admin-gray-500"
                    >
                      {d.label}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </div>
  );
}

interface AnalyticsSectionProps {
  getToken: () => Promise<string | null>;
}

export function AnalyticsSection({ getToken }: AnalyticsSectionProps) {
  const initialRange = presetRange(30);
  const [fromDate, setFromDate] = useState(initialRange.from);
  const [toDate, setToDate] = useState(initialRange.to);
  const [compare, setCompare] = useState<AnalyticsCompare>('previous');
  // A chosen preset is saved as "last N days", so a saved report stays current.
  const [presetDays, setPresetDays] = useState<number | null>(30);

  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [reports, setReports] = useState<SavedReport[]>([]);
  const [reportsError, setReportsError] = useState<string | null>(null);
  const [reportName, setReportName] = useState('');
  const [isSavingReport, setIsSavingReport] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [exportErr, setExportErr] = useState<string | null>(null);
  const topRef = useRef<HTMLElement>(null);

  const loadAnalytics = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Your session expired. Please sign in again.');
        const res = await fetchAnalytics(token, { from: fromDate, to: toDate, compare }, signal);
        if (signal?.aborted) return;
        setData(res);
      } catch (err) {
        if (signal?.aborted) return;
        setData(null);
        setError(err instanceof ApiError ? err.message : 'Unable to load analytics.');
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [getToken, fromDate, toDate, compare],
  );

  const loadSavedReports = useCallback(
    async (signal?: AbortSignal) => {
      setReportsError(null);
      try {
        const token = await getToken();
        if (!token) return;
        const rows = await fetchSavedReports(token, signal);
        if (signal?.aborted) return;
        setReports(rows);
      } catch (err) {
        if (signal?.aborted) return;
        setReportsError(err instanceof ApiError ? err.message : 'Unable to load saved reports.');
      }
    },
    [getToken],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadAnalytics(controller.signal);
    return () => controller.abort();
  }, [loadAnalytics]);

  useEffect(() => {
    const controller = new AbortController();
    void loadSavedReports(controller.signal);
    return () => controller.abort();
  }, [loadSavedReports]);

  const applyPreset = (days: number) => {
    const next = presetRange(days);
    setPresetDays(days);
    setFromDate(next.from);
    setToDate(next.to);
  };

  const applyThisYear = () => {
    const today = todayIst();
    setPresetDays(null);
    setFromDate(`${today.slice(0, 4)}-01-01`);
    setToDate(today);
  };

  const handleSaveReport = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = reportName.trim();
    if (!trimmed) {
      setActionErr('Enter a name for this saved report.');
      return;
    }
    setIsSavingReport(true);
    setActionErr(null);
    setActionMsg(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      await createSavedReport(token, trimmed, {
        ...(presetDays !== null ? { presetDays } : { fromDate, toDate }),
        compare,
      });
      setReportName('');
      setActionMsg('Report saved.');
      await loadSavedReports();
    } catch (err) {
      setActionErr(err instanceof ApiError ? err.message : 'Unable to save report.');
    } finally {
      setIsSavingReport(false);
    }
  };

  const handleDeleteReport = async (report: SavedReport) => {
    if (!window.confirm(`Delete saved report "${report.name}"?`)) return;
    setActionErr(null);
    setActionMsg(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      await deleteSavedReport(token, report.id);
      setActionMsg('Report deleted.');
      await loadSavedReports();
    } catch (err) {
      setActionErr(err instanceof ApiError ? err.message : 'Unable to delete report.');
    }
  };

  const handleApplySavedReport = (report: SavedReport) => {
    if (report.config.fromDate && report.config.toDate) {
      setPresetDays(null);
      setFromDate(report.config.fromDate);
      setToDate(report.config.toDate);
    } else {
      applyPreset(report.config.presetDays ?? 30);
    }
    setCompare(report.config.compare);
    topRef.current?.scrollIntoView?.({ block: 'start' });
  };

  const handleExport = async () => {
    setIsExporting(true);
    setExportErr(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      await exportAnalyticsXlsx(token, { from: fromDate, to: toDate, compare });
    } catch (err) {
      setExportErr(err instanceof ApiError ? err.message : 'Unable to export workbook.');
    } finally {
      setIsExporting(false);
    }
  };

  const summary = data?.summary;
  const prev = data?.previous;

  return (
    <div className="flex flex-col gap-5">
      {/* Controls */}
      <section ref={topRef} className="studio-card flex scroll-mt-24 flex-col gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-label text-[11px] font-semibold uppercase tracking-[0.14em] text-admin-green-800">
              Reports &amp; Trends
            </p>
            <h2 className="font-headline text-headline-md text-admin-gray-900">Analytics</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void loadAnalytics()}
              disabled={isLoading}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-admin-gray-200 bg-white px-3 text-sm font-medium text-admin-gray-800 hover:bg-admin-gray-100 disabled:opacity-50"
            >
              <RefreshCw className="h-4 w-4" aria-hidden />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => void handleExport()}
              disabled={isExporting || isLoading}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-admin-green-700 px-4 text-sm font-medium text-white hover:bg-admin-green-800 disabled:opacity-50"
            >
              <Download className="h-4 w-4" aria-hidden />
              {isExporting ? 'Exporting…' : 'Export Excel'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {[
            { label: 'Last 7 days', days: 7, action: () => applyPreset(7) },
            { label: 'Last 30 days', days: 30, action: () => applyPreset(30) },
            { label: 'Last 90 days', days: 90, action: () => applyPreset(90) },
            { label: 'This year', days: undefined, action: applyThisYear },
          ].map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={preset.action}
              aria-pressed={preset.days === presetDays}
              className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-sm font-medium text-admin-gray-700 hover:bg-admin-gray-100 aria-pressed:border-admin-green-700 aria-pressed:text-admin-green-800"
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="analytics-from" className="text-sm font-medium text-admin-gray-700">
              From (IST)
            </label>
            <input
              id="analytics-from"
              type="date"
              value={fromDate}
              onChange={(e) => {
                if (!e.target.value) return;
                setPresetDays(null);
                setFromDate(e.target.value);
              }}
              className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-base"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="analytics-to" className="text-sm font-medium text-admin-gray-700">
              To (IST)
            </label>
            <input
              id="analytics-to"
              type="date"
              value={toDate}
              onChange={(e) => {
                if (!e.target.value) return;
                setPresetDays(null);
                setToDate(e.target.value);
              }}
              className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-base"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="analytics-compare" className="text-sm font-medium text-admin-gray-700">
              Comparison
            </label>
            <select
              id="analytics-compare"
              value={compare}
              onChange={(e) => setCompare(e.target.value as AnalyticsCompare)}
              className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-base"
            >
              <option value="previous">Previous period</option>
              <option value="none">No comparison</option>
            </select>
          </div>
        </div>

        {exportErr && (
          <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">
            {exportErr}
          </p>
        )}
      </section>

      {/* Main state */}
      {isLoading ? (
        <div
          aria-busy="true"
          className="studio-card flex min-h-[180px] items-center justify-center text-sm text-admin-gray-500"
        >
          Loading analytics…
        </div>
      ) : error ? (
        <div role="alert" className="studio-card flex flex-col items-start gap-3">
          <p className="text-sm text-rose-800">{error}</p>
          <button
            type="button"
            onClick={() => void loadAnalytics()}
            className="min-h-[44px] rounded-xl bg-admin-green-700 px-4 text-sm font-medium text-white"
          >
            Retry
          </button>
        </div>
      ) : data && summary ? (
        <>
          <p className="text-sm text-admin-gray-600">
            Showing {formatIsoDate(data.fromDate)} to {formatIsoDate(data.toDate)} (IST)
            {data.previousFromDate && data.previousToDate
              ? ` · compared to ${formatIsoDate(data.previousFromDate)} to ${formatIsoDate(data.previousToDate)}`
              : ''}
            {!data.moneyVisible ? ' · Money figures hidden for your role' : ''}
          </p>

          {/* KPI Tiles */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {data.moneyVisible && (
              <>
                <div className="studio-card flex flex-col gap-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-admin-gray-500">
                    Net collections
                  </span>
                  <span className="text-xl font-semibold tabular-nums sm:text-2xl text-admin-gray-900">
                    {formatPaiseInr(summary.netCollectionsPaise)}
                  </span>
                  {prev && (
                    <span className="text-xs text-admin-gray-600">
                      {formatDeltaWords(summary.netCollectionsPaise, prev.netCollectionsPaise)}
                    </span>
                  )}
                </div>
                <div className="studio-card flex flex-col gap-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-admin-gray-500">
                    Refunds processed
                  </span>
                  <span className="text-xl font-semibold tabular-nums sm:text-2xl text-admin-gray-900">
                    {formatPaiseInr(summary.refundsPaise)}
                  </span>
                  {prev && (
                    <span className="text-xs text-admin-gray-600">
                      {formatDeltaWords(summary.refundsPaise, prev.refundsPaise)}
                    </span>
                  )}
                </div>
                <div className="studio-card flex flex-col gap-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-admin-gray-500">
                    Avg booking value
                  </span>
                  <span className="text-xl font-semibold tabular-nums sm:text-2xl text-admin-gray-900">
                    {formatPaiseInr(summary.avgBookingValuePaise)}
                  </span>
                  {prev && (
                    <span className="text-xs text-admin-gray-600">
                      {formatDeltaWords(summary.avgBookingValuePaise, prev.avgBookingValuePaise)}
                    </span>
                  )}
                </div>
              </>
            )}
            <div className="studio-card flex flex-col gap-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-admin-gray-500">
                Bookings
              </span>
              <span className="text-xl font-semibold tabular-nums sm:text-2xl text-admin-gray-900">
                {summary.bookings.toLocaleString('en-IN')}
              </span>
              {prev && (
                <span className="text-xs text-admin-gray-600">
                  {formatDeltaWords(summary.bookings, prev.bookings)}
                </span>
              )}
            </div>
            <div className="studio-card flex flex-col gap-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-admin-gray-500">
                Seats booked
              </span>
              <span className="text-xl font-semibold tabular-nums sm:text-2xl text-admin-gray-900">
                {summary.seats.toLocaleString('en-IN')}
              </span>
              {prev && (
                <span className="text-xs text-admin-gray-600">
                  {formatDeltaWords(summary.seats, prev.seats)}
                </span>
              )}
            </div>
            <div className="studio-card flex flex-col gap-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-admin-gray-500">
                Repeat customer share
              </span>
              <span className="text-xl font-semibold tabular-nums sm:text-2xl text-admin-gray-900">
                {summary.repeatCustomerSharePct !== null
                  ? `${summary.repeatCustomerSharePct.toFixed(1)}%`
                  : '—'}
              </span>
              {prev && (
                <span className="text-xs text-admin-gray-600">
                  {formatDeltaWords(summary.repeatCustomerSharePct, prev.repeatCustomerSharePct, {
                    isPctPoints: true,
                  }) ?? 'No base in previous period'}
                </span>
              )}
            </div>
            <div className="studio-card flex flex-col gap-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-admin-gray-500">
                Cancellation rate
              </span>
              <span className="text-xl font-semibold tabular-nums sm:text-2xl text-admin-gray-900">
                {summary.cancellationRatePct !== null
                  ? `${summary.cancellationRatePct.toFixed(1)}%`
                  : '—'}
              </span>
              {prev && (
                <span className="text-xs text-admin-gray-600">
                  {formatDeltaWords(summary.cancellationRatePct, prev.cancellationRatePct, {
                    isPctPoints: true,
                  }) ?? 'No base in previous period'}
                </span>
              )}
            </div>
            <div className="studio-card flex flex-col gap-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-admin-gray-500">
                Lead conversion
              </span>
              <span className="text-xl font-semibold tabular-nums sm:text-2xl text-admin-gray-900">
                {summary.leadConversionPct !== null
                  ? `${summary.leadConversionPct.toFixed(1)}%`
                  : '—'}
              </span>
              <span className="text-xs text-admin-gray-600 tabular-nums">
                {summary.leadsConverted} of {summary.leadsTotal} converted
              </span>
            </div>
          </div>

          {/* Charts */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <SimpleBarSvgChart
              title={`Bookings by ${data.granularity}`}
              yAxisLabel="Bookings"
              summaryText={`${summary.bookings} bookings (${summary.seats} seats) across ${data.series.length} ${data.granularity}(s).`}
              data={data.series.map((p) => ({
                label: p.label,
                value: p.bookings,
                displayValue: `${p.bookings} (${p.seats} seats)`,
              }))}
            />
            {data.moneyVisible && (
              <SimpleBarSvgChart
                title={`Net collections by ${data.granularity}`}
                yAxisLabel="Net collections (INR)"
                summaryText={`${formatPaiseInr(summary.netCollectionsPaise)} net after ${formatPaiseInr(summary.refundsPaise)} in refunds.`}
                data={data.series.map((p) => ({
                  label: p.label,
                  value: (p.netCollectionsPaise ?? 0) / 100,
                  displayValue: formatPaiseInr(p.netCollectionsPaise),
                }))}
              />
            )}
          </div>

          {/* Sources & Leads */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section className="studio-card flex flex-col gap-3">
              <h3 className="font-headline text-lg text-admin-gray-900">Booking sources</h3>
              {data.sources.length === 0 ? (
                <p className="text-sm text-admin-gray-500">No confirmed bookings in this range.</p>
              ) : (
                <div className={ADMIN_TABLE_WRAP}>
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className={ADMIN_TABLE_THEAD_ROW}>
                        <th className={CELL_TH}>Source</th>
                        <th className={`${CELL_TH} text-right`}>Bookings</th>
                        <th className={`${CELL_TH} text-right`}>Seats</th>
                        <th className={`${CELL_TH} text-right`}>Share</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.sources.map((row) => (
                        <tr key={row.source} className={ADMIN_TABLE_TR}>
                          <td className={CELL_TD}>{humanSourceLabel(row.source)}</td>
                          <td className={`${CELL_TD} text-right tabular-nums`}>
                            {row.bookings}
                          </td>
                          <td className={`${CELL_TD} text-right tabular-nums`}>
                            {row.seats}
                          </td>
                          <td className={`${CELL_TD} text-right tabular-nums`}>
                            {row.sharePct !== null ? `${row.sharePct.toFixed(1)}%` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="studio-card flex flex-col gap-3">
              <h3 className="font-headline text-lg text-admin-gray-900">Leads by source</h3>
              {data.leadsBySource.length === 0 ? (
                <p className="text-sm text-admin-gray-500">No leads captured in this range.</p>
              ) : (
                <div className={ADMIN_TABLE_WRAP}>
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className={ADMIN_TABLE_THEAD_ROW}>
                        <th className={CELL_TH}>Source</th>
                        <th className={`${CELL_TH} text-right`}>Leads</th>
                        <th className={`${CELL_TH} text-right`}>Converted</th>
                        <th className={`${CELL_TH} text-right`}>Rate</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.leadsBySource.map((row) => (
                        <tr key={row.source} className={ADMIN_TABLE_TR}>
                          <td className={CELL_TD}>{humanSourceLabel(row.source)}</td>
                          <td className={`${CELL_TD} text-right tabular-nums`}>
                            {row.total}
                          </td>
                          <td className={`${CELL_TD} text-right tabular-nums`}>
                            {row.converted}
                          </td>
                          <td className={`${CELL_TD} text-right tabular-nums`}>
                            {row.conversionPct !== null ? `${row.conversionPct.toFixed(1)}%` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          {data.attribution && <EnquiryToRevenuePanel data={data.attribution} />}

          {/* Occupancy & Top trips */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section className="studio-card flex flex-col gap-3">
              <h3 className="font-headline text-lg text-admin-gray-900">
                Occupancy by trip &amp; departure month
              </h3>
              {data.occupancy.length === 0 ? (
                <p className="text-sm text-admin-gray-500">No departures in this range.</p>
              ) : (
                <div className={ADMIN_TABLE_WRAP}>
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className={ADMIN_TABLE_THEAD_ROW}>
                        <th className={CELL_TH}>Trip</th>
                        <th className={CELL_TH}>Month</th>
                        <th className={`${CELL_TH} text-right`}>Filled</th>
                        <th className={`${CELL_TH} text-right`}>Occupancy</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.occupancy.map((row) => (
                        <tr key={`${row.tripId}-${row.month}`} className={ADMIN_TABLE_TR}>
                          <td className={CELL_TD}>{row.tripTitle}</td>
                          <td className={`${CELL_TD} tabular-nums`}>
                            {formatMonthKey(row.month)}
                          </td>
                          <td className={`${CELL_TD} text-right tabular-nums`}>
                            {row.bookedSeats} / {row.totalSeats}
                          </td>
                          <td className={`${CELL_TD} text-right tabular-nums`}>
                            {row.occupancyPct !== null ? `${row.occupancyPct.toFixed(1)}%` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="studio-card flex flex-col gap-3">
              <h3 className="font-headline text-lg text-admin-gray-900">Top trips</h3>
              {data.topTrips.length === 0 ? (
                <p className="text-sm text-admin-gray-500">No active trip bookings in range.</p>
              ) : (
                <div className={ADMIN_TABLE_WRAP}>
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className={ADMIN_TABLE_THEAD_ROW}>
                        <th className={CELL_TH}>Trip</th>
                        <th className={`${CELL_TH} text-right`}>Bookings</th>
                        <th className={`${CELL_TH} text-right`}>Seats</th>
                        {data.moneyVisible && (
                          <th className={`${CELL_TH} text-right`}>Net</th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {data.topTrips.map((row) => (
                        <tr key={row.tripId} className={ADMIN_TABLE_TR}>
                          <td className={CELL_TD}>{row.tripTitle}</td>
                          <td className={`${CELL_TD} text-right tabular-nums`}>
                            {row.bookings}
                          </td>
                          <td className={`${CELL_TD} text-right tabular-nums`}>
                            {row.seats}
                          </td>
                          {data.moneyVisible && (
                            <td className={`${CELL_TD} text-right tabular-nums`}>
                              {formatPaiseInr(row.netCollectionsPaise)}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </>
      ) : null}

      {/* Saved reports */}
      <section className="studio-card flex flex-col gap-4">
        <h3 className="font-headline text-lg text-admin-gray-900">Saved reports (private)</h3>
        <form
          onSubmit={(e) => void handleSaveReport(e)}
          className="flex flex-col gap-2 sm:flex-row"
        >
          <label htmlFor="saved-report-name" className="sr-only">
            Report name
          </label>
          <input
            id="saved-report-name"
            type="text"
            maxLength={100}
            value={reportName}
            onChange={(e) => setReportName(e.target.value)}
            placeholder="Name this report (e.g. Monthly Ops Review)"
            className="min-h-[44px] flex-1 rounded-xl border border-admin-gray-200 bg-white px-3 text-base"
          />
          <button
            type="submit"
            disabled={isSavingReport}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-admin-green-700 px-4 text-sm font-medium text-white hover:bg-admin-green-800 disabled:opacity-50"
          >
            <Save className="h-4 w-4" aria-hidden />
            {isSavingReport ? 'Saving…' : 'Save view'}
          </button>
        </form>

        {actionMsg && (
          <p role="status" className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            {actionMsg}
          </p>
        )}
        {actionErr && (
          <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">
            {actionErr}
          </p>
        )}

        {reportsError ? (
          <p role="alert" className="text-sm text-rose-800">
            {reportsError}
          </p>
        ) : reports.length === 0 ? (
          <p className="text-sm text-admin-gray-500">No saved reports yet (max 20).</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {reports.map((report) => (
              <li
                key={report.id}
                className="flex flex-col gap-2 rounded-xl border border-admin-gray-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-admin-gray-900">{report.name}</p>
                  <p className="text-xs text-admin-gray-500">
                    {report.config.fromDate && report.config.toDate
                      ? `${formatIsoDate(report.config.fromDate)} to ${formatIsoDate(report.config.toDate)}`
                      : `Last ${report.config.presetDays ?? 30} days`}
                    {' · '}
                    {report.config.compare === 'previous' ? 'With previous period' : 'No compare'}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleApplySavedReport(report)}
                    className="min-h-[44px] rounded-xl border border-admin-gray-200 px-3 text-sm font-medium text-admin-gray-800 hover:bg-admin-gray-100"
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteReport(report)}
                    aria-label={`Delete ${report.name}`}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-rose-200 text-rose-700 hover:bg-rose-50"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
