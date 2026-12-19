import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Filter,
  Info,
  RotateCcw,
} from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  fetchReconciliation,
  markReconciliation,
} from '../../../services/financeOpsApi';
import type {
  ReconciliationRow,
  ReconciliationStateFilter,
} from '../../../types/financeOps';
import { formatDateTimeIst } from '../../../utils/batchLifecycle';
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
  statusBadgeClass,
} from '../AdminFormPrimitives';
import { WebhookHistoryPanel } from './WebhookHistoryPanel';

const FLAG_DEFS: Array<{
  key: 'amountMismatch' | 'missingProviderId' | 'bookingNotConfirmed' | 'hasFailureReason';
  label: string;
  explanation: string;
  badgeClass: string;
}> = [
  {
    key: 'amountMismatch',
    label: 'Amount mismatch',
    explanation: 'Captured payment amount differs from the expected booking amount.',
    badgeClass: 'bg-error-container text-danger-ink',
  },
  {
    key: 'missingProviderId',
    label: 'Missing provider ID',
    explanation: 'No external gateway payment ID is recorded for this payment.',
    badgeClass: 'bg-warning-container text-warning',
  },
  {
    key: 'bookingNotConfirmed',
    label: 'Booking not confirmed',
    explanation: 'Payment is captured while the booking is not in CONFIRMED/COMPLETED state.',
    badgeClass: 'bg-warning-container text-warning',
  },
  {
    key: 'hasFailureReason',
    label: 'Late / duplicate note',
    explanation: 'Payment carries a failure or refund-required note from webhook processing.',
    badgeClass: 'bg-rose-100 text-rose-900',
  },
];

const STATE_OPTIONS: Array<{ value: ReconciliationStateFilter; label: string }> = [
  { value: 'open', label: 'Open' },
  { value: 'done', label: 'Done' },
  { value: 'all', label: 'All' },
];

const INPUT_CLASS =
  'min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-600/30';

/** The server accepts at most this many payments in one request. */
const MAX_PER_REQUEST = 200;

interface ReconciliationSectionProps {
  getToken: () => Promise<string | null>;
}

export function ReconciliationSection({ getToken }: ReconciliationSectionProps) {
  const headingId = useId();
  const [stateFilter, setStateFilter] = useState<ReconciliationStateFilter>('open');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [rows, setRows] = useState<ReconciliationRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [settlementRef, setSettlementRef] = useState('');
  const [isSaving, setIsSaving] = useState(false);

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
        const res = await fetchReconciliation(
          token,
          {
            state: stateFilter,
            from: fromDate || undefined,
            to: toDate || undefined,
          },
          signal,
        );
        if (signal?.aborted || seq !== seqRef.current) return;
        setRows(res.rows);
        setSelectedIds(new Set());
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== seqRef.current) return;
        setError(err instanceof Error ? err.message : 'Unable to load reconciliation records.');
      } finally {
        if (!signal?.aborted && seq === seqRef.current) setIsLoading(false);
      }
    },
    [getToken, stateFilter, fromDate, toDate],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedRows = rows.filter((r) => selectedIds.has(r.paymentId));
  const selectedOpen = selectedRows.filter((r) => !r.reconciledAt).map((r) => r.paymentId);
  const selectedDone = selectedRows.filter((r) => r.reconciledAt).map((r) => r.paymentId);

  const allSelected = rows.length > 0 && rows.every((r) => selectedIds.has(r.paymentId));
  const toggleAll = () => {
    if (allSelected) setSelectedIds(new Set());
    else setSelectedIds(new Set(rows.map((r) => r.paymentId)));
  };

  const handleMark = async (paymentIds: string[], reconciled: boolean) => {
    if (paymentIds.length === 0 || isSaving) return;
    setIsSaving(true);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      let updated = 0;
      for (let i = 0; i < paymentIds.length; i += MAX_PER_REQUEST) {
        const res = await markReconciliation(token, {
          paymentIds: paymentIds.slice(i, i + MAX_PER_REQUEST),
          settlementReference: reconciled ? settlementRef.trim() || null : null,
          reconciled,
        });
        updated += res.updated;
      }
      setSettlementRef('');
      setNotice(
        reconciled
          ? `Marked ${updated} payment(s) as reconciled.`
          : `Reopened ${updated} payment(s).`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update reconciliation status.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-5 pb-24">
      <div>
        <h2 id={headingId} className="font-headline text-[22px] leading-7 text-admin-gray-900">
          Payment Reconciliation
        </h2>
        <p className="text-sm text-admin-gray-600">
          Review captured payments for internal flags and record settlement references.
        </p>
      </div>

      {/* Permanent disclosure banner */}
      <div
        role="note"
        className="flex items-start gap-2.5 rounded-2xl border border-admin-gold-200 bg-admin-gold-50 p-4 text-sm text-admin-gold-900"
      >
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-admin-gold-800" aria-hidden="true" />
        <p className="font-medium">
          This compares our own records. Check totals against the Razorpay settlement report.
        </p>
      </div>

      {/* Flag legend */}
      <details className="rounded-2xl border border-admin-gray-200 bg-white px-4">
        <summary className="flex min-h-[44px] cursor-pointer items-center text-sm font-semibold text-admin-gray-800">
          What the flags mean
        </summary>
        <ul className="grid pb-4 grid-cols-1 gap-2 text-xs sm:grid-cols-2">
          {FLAG_DEFS.map((f) => (
            <li key={f.key} className="flex items-start gap-2">
              <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${f.badgeClass}`}>
                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                {f.label}
              </span>
              <span className="text-admin-gray-600">{f.explanation}</span>
            </li>
          ))}
        </ul>
      </details>

      {/* State pills + date range */}
      <div className="flex flex-col gap-3 rounded-2xl border border-admin-gray-200 bg-white p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div role="tablist" aria-label="Reconciliation state" className="flex gap-1 rounded-full border border-admin-gray-200 bg-admin-gray-50 p-1">
            {STATE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="tab"
                aria-selected={stateFilter === opt.value}
                onClick={() => setStateFilter(opt.value)}
                className={`min-h-[44px] md:min-h-[36px] rounded-full px-4 text-sm font-semibold transition-colors ${
                  stateFilter === opt.value
                    ? 'bg-admin-green-700 text-white'
                    : 'text-admin-gray-700 hover:text-admin-gray-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((o) => !o)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-admin-gray-300 bg-white px-3.5 text-sm font-semibold text-admin-gray-800 md:hidden"
          >
            <Filter className="h-4 w-4" aria-hidden="true" />
            <span>Dates</span>
          </button>
        </div>

        <div className={`${filtersOpen ? 'grid' : 'hidden'} grid-cols-1 gap-3 sm:grid-cols-2 md:grid md:max-w-lg`}>
          <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
            From date
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className={INPUT_CLASS}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
            To date
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className={INPUT_CLASS}
            />
          </label>
        </div>
      </div>

      {notice && (
        <p role="status" className="rounded-xl border border-admin-green-200 bg-admin-green-50 p-3 text-sm text-admin-green-800">
          {notice}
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

      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="Loading reconciliation records"
          className="h-40 rounded-2xl border border-admin-gray-200 bg-white animate-pulse"
        />
      ) : rows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-admin-gray-300 bg-white p-8 text-center text-sm text-admin-gray-600">
          No captured payments match this filter.
        </div>
      ) : (
        <div className="space-y-3">
          <label className="studio-raw inline-flex min-h-[44px] cursor-pointer items-center gap-2 px-1 text-sm font-semibold text-admin-gray-700">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={toggleAll}
              className="h-4 w-4 rounded border-admin-gray-300 accent-admin-green-700"
            />
            <span>Select all ({rows.length})</span>
          </label>

          <div className={RT_WRAP}>
            <table className={RT_TABLE}>
              <thead className={RT_THEAD}>
                <tr className={ADMIN_TABLE_THEAD_ROW}>
                  <th className={ADMIN_TABLE_TH}>Payment</th>
                  <th className={ADMIN_TABLE_TH}>Amount</th>
                  <th className={ADMIN_TABLE_TH}>Flags</th>
                  <th className={ADMIN_TABLE_TH}>Status</th>
                  <th className={`${ADMIN_TABLE_TH} text-right`}>Action</th>
                </tr>
              </thead>
              <tbody className={RT_TBODY}>
                {rows.map((row) => {
                  const activeFlags = FLAG_DEFS.filter((f) => row[f.key]);
                  const isDone = Boolean(row.reconciledAt);
                  const checked = selectedIds.has(row.paymentId);
                  return (
                    <tr key={row.paymentId} className={RT_TR}>
                      <td className={RT_TD_TITLE}>
                        <label className="studio-raw flex cursor-pointer items-start gap-2.5">
                          <input
                            type="checkbox"
                            aria-label={`Select payment ${row.bookingReference}`}
                            checked={checked}
                            onChange={() => toggleSelect(row.paymentId)}
                            className="mt-1 h-4 w-4 shrink-0 rounded border-admin-gray-300 accent-admin-green-700"
                          />
                          <span className="min-w-0">
                            <span className="block font-mono text-sm font-semibold text-admin-gray-900">
                              {row.bookingReference}
                            </span>
                            <span className="block text-xs text-admin-gray-500 break-all">
                              {row.provider} · {row.providerPaymentId || row.providerOrderId}
                            </span>
                            {row.capturedAt && (
                              <span className="block text-xs text-admin-gray-500">
                                {formatDateTimeIst(row.capturedAt)}
                              </span>
                            )}
                          </span>
                        </label>
                      </td>
                      <td className={`${RT_TD} tabular-nums font-semibold`} data-label="Amount">
                        {formatPaise(row.amountPaise)}
                      </td>
                      <td className={RT_TD} data-label="Flags">
                        <div className="flex flex-wrap justify-end gap-1 md:justify-start">
                          {activeFlags.length === 0 ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-admin-green-50 px-2 py-0.5 font-mono text-[11px] font-medium text-admin-green-800">
                              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                              OK
                            </span>
                          ) : (
                            activeFlags.map((f) => (
                              <span
                                key={f.key}
                                title={f.explanation}
                                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold uppercase ${f.badgeClass}`}
                              >
                                <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
                                {f.label}
                              </span>
                            ))
                          )}
                          {row.failureReason && (
                            <p className="w-full text-xs text-rose-800 mt-0.5">
                              {row.failureReason}
                            </p>
                          )}
                        </div>
                      </td>
                      <td className={RT_TD} data-label="Status">
                        <div className="flex flex-col items-end gap-1 md:items-start">
                          {isDone ? (
                            <>
                              <span className={statusBadgeClass('CONFIRMED')}>Reconciled</span>
                              {row.settlementReference && (
                                <span className="font-mono text-xs text-admin-gray-600">
                                  Ref: {row.settlementReference}
                                </span>
                              )}
                              {row.reconciledAt && (
                                <span className="text-[11px] text-admin-gray-500">
                                  {formatDateTimeIst(row.reconciledAt)}
                                </span>
                              )}
                            </>
                          ) : (
                            <span className={statusBadgeClass('PENDING')}>Open</span>
                          )}
                        </div>
                      </td>
                      <td className={RT_TD_ACTIONS}>
                        {isDone ? (
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => void handleMark([row.paymentId], false)}
                            className={`${ADMIN_TABLE_ACTION_BTN} w-full sm:w-auto gap-1`}
                          >
                            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Undo</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => void handleMark([row.paymentId], true)}
                            className={`${ADMIN_TABLE_ACTION_BTN} w-full sm:w-auto`}
                          >
                            Mark reconciled
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sticky multi-select action bar */}
      {selectedIds.size > 0 && (
        <div
          role="region"
          aria-label="Bulk reconciliation actions"
          className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] lg:bottom-4 z-30 flex flex-col gap-3 rounded-2xl border border-admin-green-700/30 bg-admin-green-950 p-4 text-white shadow-xl sm:flex-row sm:items-center sm:justify-between"
        >
          <span className="font-mono text-sm font-semibold tabular-nums">
            {selectedIds.size} selected
          </span>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              type="text"
              aria-label="Settlement reference"
              maxLength={120}
              placeholder="Settlement ref (optional)"
              value={settlementRef}
              onChange={(e) => setSettlementRef(e.target.value)}
              className="studio-raw min-h-[44px] w-full sm:w-56 rounded-xl border border-white/30 bg-white/10 px-3 text-base text-white placeholder:text-white/60 focus:border-white focus:outline-none"
            />
            <div className="flex gap-2">
              <button
                type="button"
                disabled={isSaving || selectedOpen.length === 0}
                onClick={() => void handleMark(selectedOpen, true)}
                className="min-h-[44px] flex-1 sm:flex-none rounded-xl bg-admin-green-600 px-4 text-xs font-semibold text-white disabled:opacity-50"
              >
                {isSaving ? 'Saving…' : 'Mark reconciled'}
              </button>
              <button
                type="button"
                disabled={isSaving || selectedDone.length === 0}
                onClick={() => void handleMark(selectedDone, false)}
                className="min-h-[44px] flex-1 sm:flex-none rounded-xl border border-white/30 bg-white/10 px-4 text-xs font-semibold text-white disabled:opacity-50"
              >
                Undo
              </button>
            </div>
          </div>
        </div>
      )}

      <WebhookHistoryPanel getToken={getToken} />
    </section>
  );
}
