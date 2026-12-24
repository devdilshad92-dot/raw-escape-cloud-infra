import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  MessageCircle,
  Phone,
} from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  downloadReceivablesXlsx,
  fetchReceivables,
} from '../../../services/financeOpsApi';
import type {
  ReceivableBucketName,
  ReceivableRow,
  ReceivablesResponse,
} from '../../../types/financeOps';
import type { WhatsAppTemplatesConfig } from '../../../types/landing';
import { formatIsoDate } from '../../../utils/batchLifecycle';
import { saveBlob } from '../../../utils/download';
import { formatPaise } from '../../../utils/financeLedger';
import {
  ADMIN_TABLE_ACTION_BTN,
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

const DEFAULT_BALANCE_TEMPLATE =
  'Hi {name}, a friendly reminder that ₹{balance} is pending for your {trip} ({date}). Please share the payment confirmation when done.';

const BUCKET_META: Record<
  ReceivableBucketName,
  { label: string; badgeClass: string; tileClass: string; Icon: typeof AlertTriangle }
> = {
  overdue: {
    label: 'Overdue',
    badgeClass: 'bg-error-container text-danger-ink',
    tileClass: 'border-rose-200 bg-rose-50/70',
    Icon: AlertTriangle,
  },
  '0-3': {
    label: '0–3 days',
    badgeClass: 'bg-warning-container text-warning',
    tileClass: 'border-amber-200 bg-amber-50/70',
    Icon: Clock,
  },
  '4-7': {
    label: '4–7 days',
    badgeClass: 'bg-admin-gold-50 text-admin-gold-800',
    tileClass: 'border-admin-gold-200 bg-admin-gold-50/50',
    Icon: CalendarClock,
  },
  '8-30': {
    label: '8–30 days',
    badgeClass: 'bg-admin-green-50 text-admin-green-800',
    tileClass: 'border-admin-gray-200 bg-white',
    Icon: CalendarClock,
  },
  later: {
    label: '31+ days',
    badgeClass: 'bg-admin-gray-100 text-admin-gray-700',
    tileClass: 'border-admin-gray-200 bg-white',
    Icon: CheckCircle2,
  },
};

const BUCKET_ORDER: ReceivableBucketName[] = ['overdue', '0-3', '4-7', '8-30', 'later'];

function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, '')}`;
}

function buildBalanceWhatsAppHref(
  row: ReceivableRow,
  templates?: WhatsAppTemplatesConfig | null,
): string {
  const raw = templates?.balanceReminder?.trim() || DEFAULT_BALANCE_TEMPLATE;
  const rupees = Math.round(row.balancePaise / 100).toLocaleString('en-IN');
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const passUrl = `${origin}/booking/${encodeURIComponent(row.reference)}`;
  const text = raw
    .replaceAll('{name}', row.leadName)
    .replaceAll('{trip}', row.tripTitle)
    .replaceAll('{date}', formatIsoDate(row.startDate))
    .replaceAll('{balance}', rupees)
    .replaceAll('{passUrl}', passUrl);
  const digits = row.phone.replace(/[^\d]/g, '');
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

interface ReceivablesSectionProps {
  getToken: () => Promise<string | null>;
  whatsappTemplates?: WhatsAppTemplatesConfig | null;
  onOpenBooking?: (bookingId: string) => void;
}

export function ReceivablesSection({
  getToken,
  whatsappTemplates,
  onOpenBooking,
}: ReceivablesSectionProps) {
  const headingId = useId();
  const [data, setData] = useState<ReceivablesResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeBucket, setActiveBucket] = useState<ReceivableBucketName | 'ALL'>('ALL');
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const seqRef = useRef(0);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const seq = seqRef.current + 1;
      seqRef.current = seq;
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token || signal?.aborted || seq !== seqRef.current) return;
        const res = await fetchReceivables(token, signal);
        if (signal?.aborted || seq !== seqRef.current) return;
        setData(res);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== seqRef.current) return;
        setError(err instanceof Error ? err.message : 'Unable to load receivables.');
      } finally {
        if (!signal?.aborted && seq === seqRef.current) setIsLoading(false);
      }
    },
    [getToken],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const bucketSummaries = useMemo(() => {
    const byName = new Map((data?.buckets ?? []).map((b) => [b.bucket, b]));
    return BUCKET_ORDER.map((bucket) => ({
      bucket,
      count: byName.get(bucket)?.count ?? 0,
      totalBalancePaise: byName.get(bucket)?.totalBalancePaise ?? 0,
    }));
  }, [data]);

  const filteredRows = useMemo(() => {
    const rows = data?.rows ?? [];
    if (activeBucket === 'ALL') return rows;
    return rows.filter((r) => r.bucket === activeBucket);
  }, [data, activeBucket]);

  const handleExport = async () => {
    if (isExporting) return;
    setIsExporting(true);
    setExportError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      const blob = await downloadReceivablesXlsx(token);
      saveBlob(blob, 'receivables-aging.xlsx');
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Unable to export receivables.');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id={headingId} className="font-headline text-[22px] leading-7 text-admin-gray-900">
            Receivables Aging
          </h2>
          <p className="text-sm text-admin-gray-600">
            Outstanding customer balances grouped by days to departure
            {data?.asOfDate ? ` (as of ${formatIsoDate(data.asOfDate)})` : ''}.
          </p>
        </div>
        <button
          type="button"
          disabled={isExporting}
          onClick={() => void handleExport()}
          className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-800 hover:border-admin-green-700 hover:text-admin-green-800 disabled:opacity-50"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          <span>{isExporting ? 'Exporting…' : 'Export Excel'}</span>
        </button>
      </div>

      {exportError && (
        <p role="alert" className="rounded-xl border border-error-container bg-error-container/30 p-3 text-sm text-danger-ink">
          {exportError}
        </p>
      )}

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error-container bg-error-container/30 p-4 text-sm text-danger-ink"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="min-h-[44px] rounded-lg border border-danger-ink/30 bg-white px-4 font-semibold"
          >
            Retry
          </button>
        </div>
      )}

      {isLoading && !data ? (
        <div
          aria-busy="true"
          aria-label="Loading receivables"
          className="h-40 rounded-2xl border border-admin-gray-200 bg-white animate-pulse"
        />
      ) : data ? (
        <>
          {/* Bucket filter tiles */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            <button
              type="button"
              aria-pressed={activeBucket === 'ALL'}
              onClick={() => setActiveBucket('ALL')}
              className={`min-h-[84px] rounded-2xl border p-3.5 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600 ${
                activeBucket === 'ALL'
                  ? 'border-admin-green-700 bg-admin-green-700 text-white'
                  : 'border-admin-gray-200 bg-white text-admin-gray-900 hover:border-admin-green-600'
              }`}
            >
              <p className={`font-mono text-[11px] uppercase tracking-[0.06em] ${activeBucket === 'ALL' ? 'text-admin-green-100' : 'text-admin-gray-500'}`}>
                All due ({data.rows.length})
              </p>
              <p className="mt-1 font-admin-sans text-lg font-bold tabular-nums">
                {formatPaise(data.totalBalancePaise)}
              </p>
            </button>

            {bucketSummaries.map(({ bucket, count, totalBalancePaise }) => {
              const meta = BUCKET_META[bucket];
              const Icon = meta.Icon;
              const selected = activeBucket === bucket;
              return (
                <button
                  key={bucket}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setActiveBucket(bucket)}
                  className={`min-h-[84px] rounded-2xl border p-3.5 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600 ${
                    selected
                      ? 'border-admin-green-700 ring-2 ring-admin-green-700/30 bg-white'
                      : `${meta.tileClass} hover:border-admin-green-600`
                  }`}
                >
                  <p className="flex items-center gap-1 font-mono text-[11px] font-medium uppercase tracking-[0.04em] text-admin-gray-700">
                    <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{meta.label}</span>
                    <span className="text-admin-gray-500">({count})</span>
                  </p>
                  <p className="mt-1 font-admin-sans text-lg font-bold tabular-nums text-admin-gray-900">
                    {formatPaise(totalBalancePaise)}
                  </p>
                </button>
              );
            })}
          </div>

          {filteredRows.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-admin-gray-300 bg-white p-8 text-center text-sm text-admin-gray-600">
              {activeBucket === 'ALL'
                ? 'No outstanding customer balances right now.'
                : `No balances in the "${BUCKET_META[activeBucket].label}" bucket.`}
            </div>
          ) : (
            <div className={RT_WRAP}>
              <table className={RT_TABLE}>
                <thead className={RT_THEAD}>
                  <tr className={ADMIN_TABLE_THEAD_ROW}>
                    <th className={ADMIN_TABLE_TH}>Booking</th>
                    <th className={ADMIN_TABLE_TH}>Departure</th>
                    <th className={ADMIN_TABLE_TH}>Bucket</th>
                    <th className={ADMIN_TABLE_TH}>Total</th>
                    <th className={ADMIN_TABLE_TH}>Paid</th>
                    <th className={ADMIN_TABLE_TH}>Balance</th>
                    <th className={ADMIN_TABLE_TH}>Next instalment</th>
                    <th className={`${ADMIN_TABLE_TH} text-right`}>Actions</th>
                  </tr>
                </thead>
                <tbody className={RT_TBODY}>
                  {filteredRows.map((row) => {
                    const meta = BUCKET_META[row.bucket];
                    const Icon = meta.Icon;
                    const daysLabel =
                      row.daysToDeparture < 0
                        ? `${Math.abs(row.daysToDeparture)}d past`
                        : row.daysToDeparture === 0
                          ? 'Today'
                          : `in ${row.daysToDeparture}d`;
                    return (
                      <tr key={row.bookingId} className={RT_TR}>
                        <td className={RT_TD_TITLE}>
                          <p className="font-semibold text-admin-gray-900">{row.leadName}</p>
                          <p className="font-mono text-xs text-admin-gray-500">
                            {row.reference} · {row.tripTitle} ({row.batchCode})
                          </p>
                        </td>
                        <td className={RT_TD} data-label="Departure">
                          <span className="text-sm text-admin-gray-900">
                            {formatIsoDate(row.startDate)}{' '}
                            <span className="font-mono text-xs text-admin-gray-500">({daysLabel})</span>
                          </span>
                        </td>
                        <td className={RT_TD} data-label="Bucket">
                          <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase ${meta.badgeClass}`}>
                            <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>{meta.label}</span>
                          </span>
                        </td>
                        <td className={`${RT_TD} tabular-nums`} data-label="Total">
                          {formatPaise(row.totalPaise)}
                        </td>
                        <td className={`${RT_TD} tabular-nums text-admin-green-700`} data-label="Paid">
                          {formatPaise(row.paidPaise)}
                        </td>
                        <td className={`${RT_TD} tabular-nums font-bold text-danger-ink`} data-label="Balance">
                          {formatPaise(row.balancePaise)}
                        </td>
                        <td className={`${RT_TD} tabular-nums`} data-label="Next instalment">
                          {row.nextDueOn ? (
                            <span className="flex flex-col">
                              <span>
                                {formatPaise(row.nextDuePaise ?? 0)} by {formatIsoDate(row.nextDueOn)}
                              </span>
                              {(row.overduePaise ?? 0) > 0 && (
                                <span className="text-xs font-semibold text-danger-ink">
                                  {formatPaise(row.overduePaise ?? 0)} overdue
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-admin-gray-500">No schedule</span>
                          )}
                        </td>
                        <td className={RT_TD_ACTIONS}>
                          <div className="flex w-full flex-wrap justify-end gap-1.5">
                            <a
                              href={telHref(row.phone)}
                              aria-label={`Call ${row.leadName}`}
                              className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-1 rounded-lg border border-admin-gray-300 bg-white px-2.5 text-xs font-semibold text-admin-gray-800 hover:border-admin-green-700"
                            >
                              <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Call</span>
                            </a>
                            <a
                              href={buildBalanceWhatsAppHref(row, whatsappTemplates)}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`WhatsApp reminder to ${row.leadName}`}
                              className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-1 rounded-lg border border-admin-green-200 bg-admin-green-50 px-2.5 text-xs font-semibold text-admin-green-800 hover:border-admin-green-700"
                            >
                              <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Remind</span>
                            </a>
                            {onOpenBooking && (
                              <button
                                type="button"
                                onClick={() => onOpenBooking(row.bookingId)}
                                className={`${ADMIN_TABLE_ACTION_BTN} flex-1 sm:flex-none gap-1`}
                              >
                                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Open</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}
