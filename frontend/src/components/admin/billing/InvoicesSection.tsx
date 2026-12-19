import { AlertTriangle, Download, SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  exportBillingDocumentsXlsx,
  fetchBillingMeta,
  fetchGstReport,
  searchBillingDocuments,
} from '../../../services/billingApi';
import type { AdminBatch, AdminTrip } from '../../../types/admin';
import type {
  BillingDocumentItem,
  BillingDocumentSearchRequest,
  BillingKind,
  BillingMetaResponse,
  BillingPaymentStatus,
  BillingSearchResponse,
  BillingState,
  GstReportResponse,
} from '../../../types/billing';
import { formatIsoDate, todayIst } from '../../../utils/batchLifecycle';
import {
  billingKindLabel,
  billingPaymentBadgeClass,
  billingPaymentStatusLabel,
  billingStateBadgeClass,
  billingStateLabel,
  formatRateBps,
} from '../../../utils/billingLabels';
import { saveBlob } from '../../../utils/download';
import { formatPaise } from '../../../utils/financeLedger';
import {
  ADMIN_TABLE_ACTION_BTN,
  ADMIN_TABLE_TD,
  ADMIN_TABLE_TH,
  ADMIN_TABLE_THEAD_ROW,
  ADMIN_TABLE_TR,
  ADMIN_TABLE_WRAP,
} from '../AdminFormPrimitives';
import { DocumentDrawer } from './DocumentDrawer';

interface InvoicesSectionProps {
  getToken: () => Promise<string | null>;
  trips: AdminTrip[];
  batches: AdminBatch[];
  canManageBilling: boolean;
  onOpenBooking?: (bookingId: string) => void;
}

const PAGE_SIZE = 25;
const FIELD_CLASS =
  'min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base md:text-sm text-admin-gray-900 focus:border-admin-green-700 focus:outline-none';

function currentMonthStart(): string {
  const today = todayIst();
  return `${today.slice(0, 7)}-01`;
}

export function InvoicesSection({
  getToken,
  trips,
  batches,
  canManageBilling,
  onOpenBooking,
}: InvoicesSectionProps) {
  const headingId = useId();
  const [meta, setMeta] = useState<BillingMetaResponse | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);

  const [data, setData] = useState<BillingSearchResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<BillingKind | ''>('');
  const [state, setState] = useState<BillingState | ''>('');
  const [paymentStatus, setPaymentStatus] = useState<BillingPaymentStatus | ''>('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [tripId, setTripId] = useState('');
  const [batchId, setBatchId] = useState('');
  const [page, setPage] = useState(1);

  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const exportBusyRef = useRef(false);

  const [openDocId, setOpenDocId] = useState<string | null>(null);

  // GST report state (loaded only on demand)
  const [reportOpen, setReportOpen] = useState(false);
  const [reportFrom, setReportFrom] = useState(currentMonthStart);
  const [reportTo, setReportTo] = useState(todayIst);
  const [reportData, setReportData] = useState<GstReportResponse | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  const seqRef = useRef(0);

  const availableBatches = useMemo(() => {
    if (!tripId) return batches;
    return batches.filter((b) => b.tripId === tripId);
  }, [batches, tripId]);

  const buildPayload = useCallback(
    (targetPage: number): BillingDocumentSearchRequest => ({
      q: q.trim() || null,
      kind: kind || null,
      state: state || null,
      paymentStatus: paymentStatus || null,
      dateFrom: dateFrom || null,
      dateTo: dateTo || null,
      tripId: tripId || null,
      batchId: batchId || null,
      page: targetPage,
      pageSize: PAGE_SIZE,
    }),
    [q, kind, state, paymentStatus, dateFrom, dateTo, tripId, batchId],
  );

  const loadMeta = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const token = await getToken();
        if (!token || signal?.aborted) return;
        const result = await fetchBillingMeta(token, signal);
        if (!signal?.aborted) {
          setMeta(result);
          setMetaError(null);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!signal?.aborted) {
          setMetaError(err instanceof Error ? err.message : 'Unable to load billing details.');
        }
      }
    },
    [getToken],
  );

  const loadDocuments = useCallback(
    async (targetPage: number, signal?: AbortSignal) => {
      const seq = seqRef.current + 1;
      seqRef.current = seq;
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token || signal?.aborted || seq !== seqRef.current) return;
        const res = await searchBillingDocuments(token, buildPayload(targetPage), signal);
        if (signal?.aborted || seq !== seqRef.current) return;
        setData(res);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== seqRef.current) return;
        setError(err instanceof Error ? err.message : 'Unable to load documents.');
      } finally {
        if (!signal?.aborted && seq === seqRef.current) setIsLoading(false);
      }
    },
    [buildPayload, getToken],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadMeta(controller.signal);
    return () => controller.abort();
  }, [loadMeta]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadDocuments(page, controller.signal);
    }, 150);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [page, loadDocuments]);

  const handleExport = async () => {
    if (exportBusyRef.current) return;
    exportBusyRef.current = true;
    setIsExporting(true);
    setExportError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const blob = await exportBillingDocumentsXlsx(token, buildPayload(1));
      saveBlob(blob, 'billing-documents.xlsx');
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Unable to export documents.');
    } finally {
      exportBusyRef.current = false;
      setIsExporting(false);
    }
  };

  const handleLoadGstReport = async () => {
    setReportLoading(true);
    setReportError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const res = await fetchGstReport(token, { dateFrom: reportFrom, dateTo: reportTo });
      setReportData(res);
    } catch (err) {
      setReportError(err instanceof Error ? err.message : 'Unable to load GST report.');
    } finally {
      setReportLoading(false);
    }
  };

  const resetFilters = () => {
    setQ('');
    setKind('');
    setState('');
    setPaymentStatus('');
    setDateFrom('');
    setDateTo('');
    setTripId('');
    setBatchId('');
    setPage(1);
  };

  const items: BillingDocumentItem[] = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const summary = data?.summary;
  const showGst = Boolean(meta?.gstEnabled);

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id={headingId} className="font-headline text-[22px] leading-7 text-admin-gray-900">
            Invoices &amp; receipts
          </h2>
          <p className="text-sm text-admin-gray-600">
            Issued document totals match the active filters. Drafts and voided documents are excluded from totals.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {showGst && canManageBilling && (
            <button
              type="button"
              aria-expanded={reportOpen}
              onClick={() => setReportOpen((v) => !v)}
              className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-800 hover:border-admin-green-700"
            >
              {reportOpen ? 'Hide GST report' : 'GST report'}
            </button>
          )}
          {canManageBilling && (
            <button
              type="button"
              disabled={isExporting}
              onClick={() => void handleExport()}
              className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-2 rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-800 hover:border-admin-green-700 disabled:opacity-50"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>{isExporting ? 'Exporting…' : 'Export Excel'}</span>
            </button>
          )}
        </div>
      </div>

      {metaError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
        >
          <span>{metaError}</span>
          <button
            type="button"
            onClick={() => void loadMeta()}
            className="min-h-[44px] rounded-lg border border-amber-300 bg-white px-3 text-xs font-semibold"
          >
            Retry
          </button>
        </div>
      )}

      {exportError && (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
          {exportError}
        </p>
      )}

      {/* Summary cards */}
      {summary && (
        <div
          data-testid="billing-summary"
          className={`grid grid-cols-2 gap-3 ${showGst ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}
        >
          <div className="rounded-2xl border border-admin-gray-200 bg-white p-4">
            <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
              Invoiced
            </p>
            <p className="mt-1 font-admin-sans text-xl font-bold tabular-nums text-admin-gray-900">
              {formatPaise(summary.invoicedPaise)}
            </p>
          </div>
          <div className="rounded-2xl border border-admin-gray-200 bg-white p-4">
            <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
              Received
            </p>
            <p className="mt-1 font-admin-sans text-xl font-bold tabular-nums text-admin-green-700">
              {formatPaise(summary.receivedPaise)}
            </p>
          </div>
          <div className="rounded-2xl border border-admin-gray-200 bg-white p-4">
            <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
              Refunded
            </p>
            <p className="mt-1 font-admin-sans text-xl font-bold tabular-nums text-rose-800">
              {formatPaise(summary.refundedPaise)}
            </p>
          </div>
          {showGst && (
            <div className="rounded-2xl border border-admin-gray-200 bg-white p-4">
              <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
                GST
              </p>
              <p className="mt-1 font-admin-sans text-xl font-bold tabular-nums text-admin-gray-900">
                {formatPaise(summary.taxPaise)}
              </p>
            </div>
          )}
        </div>
      )}

      {/* GST report panel */}
      {showGst && canManageBilling && reportOpen && (
        <section className="studio-card space-y-4" aria-label="GST report">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <label className="flex flex-1 flex-col gap-1">
              <span className="text-xs font-semibold text-admin-gray-700">From</span>
              <input
                type="date"
                value={reportFrom}
                onChange={(e) => setReportFrom(e.target.value)}
                className={FIELD_CLASS}
              />
            </label>
            <label className="flex flex-1 flex-col gap-1">
              <span className="text-xs font-semibold text-admin-gray-700">To</span>
              <input
                type="date"
                value={reportTo}
                onChange={(e) => setReportTo(e.target.value)}
                className={FIELD_CLASS}
              />
            </label>
            <button
              type="button"
              disabled={reportLoading}
              onClick={() => void handleLoadGstReport()}
              className="min-h-[44px] rounded-xl bg-admin-green-700 px-5 text-sm font-semibold text-white disabled:opacity-50"
            >
              {reportLoading ? 'Loading…' : 'Load GST report'}
            </button>
          </div>

          {reportError && (
            <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">
              {reportError}
            </p>
          )}

          {reportData && (
            reportData.rows.length === 0 ? (
              <p className="text-sm text-admin-gray-600">No issued GST invoices in this range.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className={ADMIN_TABLE_THEAD_ROW}>
                      <th className={ADMIN_TABLE_TH}>Month</th>
                      <th className={ADMIN_TABLE_TH}>Rate</th>
                      <th className={ADMIN_TABLE_TH}>Invoices</th>
                      <th className={ADMIN_TABLE_TH}>Taxable</th>
                      <th className={ADMIN_TABLE_TH}>CGST</th>
                      <th className={ADMIN_TABLE_TH}>SGST / UTGST</th>
                      <th className={ADMIN_TABLE_TH}>IGST</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-admin-gray-100 font-mono text-xs tabular-nums">
                    {reportData.rows.map((r) => (
                      <tr key={`${r.month}-${r.rateBps}`}>
                        <td className={ADMIN_TABLE_TD}>{r.month}</td>
                        <td className={ADMIN_TABLE_TD}>{formatRateBps(r.rateBps)}</td>
                        <td className={ADMIN_TABLE_TD}>{r.count}</td>
                        <td className={ADMIN_TABLE_TD}>{formatPaise(r.taxablePaise)}</td>
                        <td className={ADMIN_TABLE_TD}>{formatPaise(r.cgstPaise)}</td>
                        <td className={ADMIN_TABLE_TD}>{formatPaise(r.sgstPaise)}</td>
                        <td className={ADMIN_TABLE_TD}>{formatPaise(r.igstPaise)}</td>
                      </tr>
                    ))}
                    <tr className="bg-admin-gray-50 font-semibold">
                      <td className={ADMIN_TABLE_TD} colSpan={2}>Total</td>
                      <td className={ADMIN_TABLE_TD}>{reportData.totals.count}</td>
                      <td className={ADMIN_TABLE_TD}>{formatPaise(reportData.totals.taxablePaise)}</td>
                      <td className={ADMIN_TABLE_TD}>{formatPaise(reportData.totals.cgstPaise)}</td>
                      <td className={ADMIN_TABLE_TD}>{formatPaise(reportData.totals.sgstPaise)}</td>
                      <td className={ADMIN_TABLE_TD}>{formatPaise(reportData.totals.igstPaise)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )
          )}
        </section>
      )}

      {/* Search & Filters */}
      <div className="flex flex-col gap-3 rounded-2xl border border-admin-gray-200 bg-white p-3 sm:p-4 shadow-sm">
        <div className="flex items-center gap-2">
          <input
            type="search"
            aria-label="Search invoices and receipts"
            maxLength={120}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder="Search number, booking ref, customer…"
            className={`${FIELD_CLASS} flex-1 min-w-0`}
          />
          <button
            type="button"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((v) => !v)}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-admin-gray-300 bg-white px-3.5 text-sm font-semibold text-admin-gray-800 lg:hidden"
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            <span>{filtersOpen ? 'Hide filters' : 'Filters'}</span>
          </button>
        </div>

        <div
          className={`${filtersOpen ? 'grid' : 'hidden'} grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid lg:grid-cols-4`}
        >
          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-admin-gray-600">Type</span>
            <select
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as BillingKind | '');
                setPage(1);
              }}
              className={FIELD_CLASS}
            >
              <option value="">All types</option>
              <option value="INVOICE">Invoice</option>
              <option value="PAYMENT_RECEIPT">Payment receipt</option>
              <option value="REFUND_RECEIPT">Refund receipt</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-admin-gray-600">Document status</span>
            <select
              value={state}
              onChange={(e) => {
                setState(e.target.value as BillingState | '');
                setPage(1);
              }}
              className={FIELD_CLASS}
            >
              <option value="">All statuses</option>
              <option value="ISSUED">Issued</option>
              <option value="DRAFT">Draft</option>
              <option value="VOID">Void</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-admin-gray-600">Payment status</span>
            <select
              value={paymentStatus}
              onChange={(e) => {
                setPaymentStatus(e.target.value as BillingPaymentStatus | '');
                setPage(1);
              }}
              className={FIELD_CLASS}
            >
              <option value="">All payments</option>
              <option value="UNPAID">Unpaid</option>
              <option value="PARTIALLY_PAID">Partially paid</option>
              <option value="PAID">Paid</option>
              <option value="PARTIALLY_REFUNDED">Partially refunded</option>
              <option value="REFUNDED">Refunded</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-admin-gray-600">Trip</span>
            <select
              value={tripId}
              onChange={(e) => {
                const nextTrip = e.target.value;
                setTripId(nextTrip);
                if (nextTrip && batchId && batches.find((b) => b.id === batchId)?.tripId !== nextTrip) {
                  setBatchId('');
                }
                setPage(1);
              }}
              className={FIELD_CLASS}
            >
              <option value="">All trips</option>
              {trips.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-admin-gray-600">Batch</span>
            <select
              value={batchId}
              onChange={(e) => {
                setBatchId(e.target.value);
                setPage(1);
              }}
              className={FIELD_CLASS}
            >
              <option value="">All batches</option>
              {availableBatches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.batchCode} ({formatIsoDate(b.startDate)})
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-admin-gray-600">From date</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              className={FIELD_CLASS}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-admin-gray-600">To date</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              className={FIELD_CLASS}
            />
          </label>
          <div className="flex items-end">
            <button
              type="button"
              onClick={resetFilters}
              className="min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-700 hover:bg-admin-gray-50"
            >
              Clear filters
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadDocuments(page)}
            className="min-h-[44px] rounded-lg border border-rose-300 bg-white px-4 font-semibold"
          >
            Retry
          </button>
        </div>
      )}

      {isLoading && !data ? (
        <div
          aria-busy="true"
          aria-label="Loading documents"
          className="h-44 rounded-2xl border border-admin-gray-200 bg-white animate-pulse"
        />
      ) : items.length === 0 && !error ? (
        <div className="rounded-2xl border border-dashed border-admin-gray-300 bg-white p-8 text-center text-sm text-admin-gray-600">
          No invoices or receipts match your filters.
        </div>
      ) : (
        <>
          {/* Mobile cards */}
          <ul className="flex flex-col gap-3 lg:hidden">
            {items.map((doc) => (
              <li
                key={doc.id}
                className="rounded-2xl border border-admin-gray-200 bg-white p-4 space-y-2.5 shadow-sm"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-mono text-sm font-semibold text-admin-gray-900 break-all">
                      {doc.number ?? 'Draft invoice'}
                    </p>
                    <p className="text-xs text-admin-gray-500">
                      {billingKindLabel(doc.kind)} · {doc.bookingReference}
                    </p>
                  </div>
                  <p className="shrink-0 font-mono text-sm font-bold tabular-nums text-admin-gray-900">
                    {formatPaise(doc.amountPaise)}
                  </p>
                </div>
                <p className="text-sm text-admin-gray-900">
                  {doc.customerName} · <span className="text-admin-gray-600">{doc.tripTitle} ({doc.batchCode})</span>
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <span className={billingStateBadgeClass(doc.state)}>
                    Document: {billingStateLabel(doc.state)}
                  </span>
                  <span className={billingPaymentBadgeClass(doc.paymentStatus)}>
                    Payment: {billingPaymentStatusLabel(doc.paymentStatus)}
                  </span>
                </div>
                {doc.isOutdated && (
                  <p className="flex items-center gap-1.5 text-xs font-medium text-amber-800">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Booking changed since this was issued
                  </p>
                )}
                <div className="flex items-center justify-between gap-2 border-t border-admin-gray-100 pt-2.5">
                  <span className="font-mono text-xs text-admin-gray-500 tabular-nums">
                    {doc.issueDate ? formatIsoDate(doc.issueDate) : 'Not issued'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setOpenDocId(doc.id)}
                    className={`${ADMIN_TABLE_ACTION_BTN} min-h-[44px]`}
                  >
                    Open
                  </button>
                </div>
              </li>
            ))}
          </ul>

          {/* Desktop table */}
          <div className={`hidden lg:block ${ADMIN_TABLE_WRAP}`}>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className={ADMIN_TABLE_THEAD_ROW}>
                    <th className={ADMIN_TABLE_TH}>Document</th>
                    <th className={ADMIN_TABLE_TH}>Customer &amp; trip</th>
                    <th className={ADMIN_TABLE_TH}>Date</th>
                    <th className={ADMIN_TABLE_TH}>Document status</th>
                    <th className={ADMIN_TABLE_TH}>Payment status</th>
                    <th className={`${ADMIN_TABLE_TH} text-right`}>Amount</th>
                    <th className={`${ADMIN_TABLE_TH} text-right`}>Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-admin-gray-100 text-sm">
                  {items.map((doc) => (
                    <tr key={doc.id} className={ADMIN_TABLE_TR}>
                      <td className={ADMIN_TABLE_TD}>
                        <p className="font-mono font-semibold text-admin-gray-900">
                          {doc.number ?? 'Draft invoice'}
                        </p>
                        <p className="text-xs text-admin-gray-500">
                          {billingKindLabel(doc.kind)} · {doc.bookingReference}
                        </p>
                        {doc.isOutdated && (
                          <p className="mt-1 flex items-center gap-1 text-xs font-medium text-amber-800">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            Booking changed since this was issued
                          </p>
                        )}
                      </td>
                      <td className={ADMIN_TABLE_TD}>
                        <p className="font-medium text-admin-gray-900">{doc.customerName}</p>
                        <p className="text-xs text-admin-gray-500">
                          {doc.tripTitle} ({doc.batchCode})
                        </p>
                      </td>
                      <td className={`${ADMIN_TABLE_TD} font-mono text-xs text-admin-gray-700 tabular-nums whitespace-nowrap`}>
                        {doc.issueDate ? formatIsoDate(doc.issueDate) : '—'}
                      </td>
                      <td className={ADMIN_TABLE_TD}>
                        <span className={billingStateBadgeClass(doc.state)}>
                          {billingStateLabel(doc.state)}
                        </span>
                      </td>
                      <td className={ADMIN_TABLE_TD}>
                        <span className={billingPaymentBadgeClass(doc.paymentStatus)}>
                          {billingPaymentStatusLabel(doc.paymentStatus)}
                        </span>
                      </td>
                      <td className={`${ADMIN_TABLE_TD} text-right font-mono font-semibold tabular-nums text-admin-gray-900 whitespace-nowrap`}>
                        {formatPaise(doc.amountPaise)}
                      </td>
                      <td className={`${ADMIN_TABLE_TD} text-right`}>
                        <button
                          type="button"
                          onClick={() => setOpenDocId(doc.id)}
                          className={ADMIN_TABLE_ACTION_BTN}
                        >
                          Open
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Server pagination */}
          <nav
            aria-label="Documents pagination"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-admin-gray-200 bg-white px-4 py-3 text-sm"
          >
            <p className="font-mono text-xs text-admin-gray-600 tabular-nums">
              Page {page} of {totalPages} · {total} {total === 1 ? 'document' : 'documents'}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1 || isLoading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-4 font-semibold text-admin-gray-800 disabled:opacity-50"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages || isLoading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-4 font-semibold text-admin-gray-800 disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </nav>
        </>
      )}

      {openDocId && (
        <DocumentDrawer
          docId={openDocId}
          getToken={getToken}
          meta={meta}
          canManageBilling={canManageBilling}
          onClose={() => setOpenDocId(null)}
          onChanged={() => void loadDocuments(page)}
          onOpenDocument={(id) => setOpenDocId(id)}
          onOpenBooking={onOpenBooking}
        />
      )}
    </section>
  );
}
