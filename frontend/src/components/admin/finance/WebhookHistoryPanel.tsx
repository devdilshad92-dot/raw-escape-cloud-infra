import { Info } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { fetchWebhookHistory } from '../../../services/financeOpsApi';
import type { WebhookHistoryResponse } from '../../../types/financeOps';
import { formatDateTimeIst } from '../../../utils/batchLifecycle';
import {
  ADMIN_TABLE_TH,
  ADMIN_TABLE_THEAD_ROW,
  RT_TABLE,
  RT_TBODY,
  RT_TD,
  RT_TD_TITLE,
  RT_THEAD,
  RT_TR,
  RT_WRAP,
} from '../AdminFormPrimitives';

interface WebhookHistoryPanelProps {
  getToken: () => Promise<string | null>;
}

const INPUT_CLASS =
  'min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none';

const STATUS_BADGE: Record<string, string> = {
  PROCESSED: 'bg-emerald-50 border border-emerald-200 text-emerald-800',
  IGNORED: 'bg-admin-gray-100 border border-admin-gray-200 text-admin-gray-700',
};

const PAGE_SIZE = 25;

/**
 * Payment webhook delivery history inside the Reconciliation tab.
 * Shows no payloads or customer data; honestly notes what WebhookEvent does not store.
 */
export function WebhookHistoryPanel({ getToken }: WebhookHistoryPanelProps) {
  const headingId = useId();
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [daysFilter, setDaysFilter] = useState('');
  const [page, setPage] = useState(1);

  const [data, setData] = useState<WebhookHistoryResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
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
        const res = await fetchWebhookHistory(
          token,
          {
            status: statusFilter || undefined,
            type: typeFilter || undefined,
            days: daysFilter ? Number(daysFilter) : undefined,
            page,
            pageSize: PAGE_SIZE,
          },
          signal,
        );
        if (signal?.aborted || seq !== seqRef.current) return;
        setData(res);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== seqRef.current) return;
        setError(err instanceof Error ? err.message : 'Unable to load webhook history.');
      } finally {
        if (!signal?.aborted && seq === seqRef.current) setIsLoading(false);
      }
    },
    [getToken, statusFilter, typeFilter, daysFilter, page],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-4 rounded-2xl border border-admin-gray-200 bg-white p-4 sm:p-5"
    >
      <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h3 id={headingId} className="font-headline text-lg text-admin-gray-900">
            Payment Webhook History
          </h3>
          <p className="text-xs text-admin-gray-600 tabular-nums">
            Last event received:{' '}
            <strong className="text-admin-gray-900">
              {data?.lastReceivedAt ? formatDateTimeIst(data.lastReceivedAt) : 'None yet'}
            </strong>
          </p>
        </div>
      </div>

      <div
        role="note"
        className="flex items-start gap-2.5 rounded-xl border border-admin-gold-200 bg-admin-gold-50 p-3 text-xs text-admin-gold-900"
      >
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-admin-gold-800" aria-hidden="true" />
        <p>
          Only accepted, unique webhook deliveries are recorded here (Processed or Ignored).
          Failed signature checks, malformed bodies, and duplicate deliveries are not stored.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
          Status
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className={INPUT_CLASS}
          >
            <option value="">All statuses</option>
            <option value="PROCESSED">Processed</option>
            <option value="IGNORED">Ignored</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
          Event type
          <input
            type="text"
            maxLength={100}
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value);
              setPage(1);
            }}
            placeholder="e.g. payment.captured"
            className={INPUT_CLASS}
          />
        </label>

        <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
          Period
          <select
            value={daysFilter}
            onChange={(e) => {
              setDaysFilter(e.target.value);
              setPage(1);
            }}
            className={INPUT_CLASS}
          >
            <option value="">All time</option>
            <option value="1">Last 24 hours</option>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
          </select>
        </label>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="min-h-[44px] sm:min-h-[36px] rounded-lg bg-admin-green-700 px-3 text-xs font-semibold text-white"
          >
            Retry
          </button>
        </div>
      )}

      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="Loading webhook history"
          className="h-28 rounded-xl border border-admin-gray-200 bg-admin-gray-50 animate-pulse"
        />
      ) : error ? null : !data || data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-admin-gray-300 p-6 text-center text-sm text-admin-gray-600">
          {data?.lastReceivedAt
            ? 'No webhook events match this filter.'
            : 'No payment webhook has been received yet.'}
        </p>
      ) : (
        <>
          <div className={RT_WRAP}>
            <table className={RT_TABLE}>
              <thead className={RT_THEAD}>
                <tr className={ADMIN_TABLE_THEAD_ROW}>
                  <th className={ADMIN_TABLE_TH}>Event</th>
                  <th className={ADMIN_TABLE_TH}>Provider</th>
                  <th className={ADMIN_TABLE_TH}>Status</th>
                  <th className={ADMIN_TABLE_TH}>Event ID</th>
                  <th className={`${ADMIN_TABLE_TH} text-right`}>Received</th>
                </tr>
              </thead>
              <tbody className={RT_TBODY}>
                {data.items.map((item) => (
                  <tr key={item.id} className={RT_TR}>
                    <td className={`${RT_TD_TITLE} font-mono text-xs font-semibold text-admin-gray-900`}>
                      {item.eventType}
                    </td>
                    <td className={RT_TD} data-label="Provider">
                      <span className="capitalize">{item.provider}</span>
                    </td>
                    <td className={RT_TD} data-label="Status">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold ${
                          STATUS_BADGE[item.status] ??
                          'bg-admin-gray-100 border border-admin-gray-200 text-admin-gray-700'
                        }`}
                      >
                        {item.status === 'PROCESSED'
                          ? 'Processed'
                          : item.status === 'IGNORED'
                            ? 'Ignored'
                            : item.status}
                      </span>
                    </td>
                    <td className={`${RT_TD} font-mono text-xs text-admin-gray-600`} data-label="Event ID">
                      …{item.eventIdSuffix}
                    </td>
                    <td
                      className={`${RT_TD} md:text-right text-xs text-admin-gray-600 tabular-nums`}
                      data-label="Received"
                    >
                      {formatDateTimeIst(item.receivedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between gap-2 pt-1 text-xs text-admin-gray-600">
              <span className="tabular-nums">
                Page {data.page} of {totalPages} ({data.total} total)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-admin-gray-300 bg-white px-3 font-semibold text-admin-gray-800 disabled:opacity-50"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-admin-gray-300 bg-white px-3 font-semibold text-admin-gray-800 disabled:opacity-50"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
