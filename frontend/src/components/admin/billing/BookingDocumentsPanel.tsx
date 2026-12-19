import { AlertTriangle, Download, FileText, Plus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  downloadBillingDocumentPdf,
  fetchBillingMeta,
  fetchBookingDocuments,
  issueDraftDocument,
  issuePaymentReceipt,
  issueRefundReceipt,
} from '../../../services/billingApi';
import type {
  BillingDocumentItem,
  BillingMetaResponse,
  BookingDocumentsResponse,
} from '../../../types/billing';
import { formatDateTimeIst } from '../../../utils/batchLifecycle';
import {
  billingKindLabel,
  billingPurposeLabel,
  billingStateBadgeClass,
  billingStateLabel,
} from '../../../utils/billingLabels';
import { saveBlob } from '../../../utils/download';
import { formatPaise } from '../../../utils/financeLedger';
import { DocumentDrawer } from './DocumentDrawer';
import { IssueInvoiceDialog } from './IssueInvoiceDialog';

interface BookingDocumentsPanelProps {
  bookingId: string;
  bookingReference: string;
  getToken: () => Promise<string | null>;
  canViewBilling: boolean;
  canManageBilling: boolean;
  canDownloadLeaderReceipts: boolean;
}

export function BookingDocumentsPanel({
  bookingId,
  bookingReference,
  getToken,
  canViewBilling,
  canManageBilling,
  canDownloadLeaderReceipts,
}: BookingDocumentsPanelProps) {
  const [data, setData] = useState<BookingDocumentsResponse | null>(null);
  const [meta, setMeta] = useState<BillingMetaResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const busyRef = useRef(false);

  const [issueOpen, setIssueOpen] = useState(false);
  const [openDocId, setOpenDocId] = useState<string | null>(null);

  const isLeaderOnly = canDownloadLeaderReceipts && !canViewBilling;

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token || signal?.aborted) return;
        const docsPromise = fetchBookingDocuments(token, bookingId, signal);
        const metaPromise = canViewBilling
          ? fetchBillingMeta(token, signal)
          : Promise.resolve(null);
        const [docsRes, metaRes] = await Promise.all([docsPromise, metaPromise]);
        if (signal?.aborted) return;
        setData(docsRes);
        setMeta(metaRes);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!signal?.aborted) {
          setError(err instanceof Error ? err.message : 'Unable to load documents.');
        }
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [bookingId, canViewBilling, getToken],
  );

  useEffect(() => {
    if (!canViewBilling && !canDownloadLeaderReceipts) return;
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [canDownloadLeaderReceipts, canViewBilling, load]);

  if (!canViewBilling && !canDownloadLeaderReceipts) return null;

  const runOnce = async (key: string, fn: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyId(key);
    setActionError(null);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  };

  const handleLeaderDownload = (doc: BillingDocumentItem) =>
    runOnce(`dl-${doc.id}`, async () => {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const blob = await downloadBillingDocumentPdf(token, doc.id);
      const safeName = (doc.number ?? `receipt-${bookingReference}`).replace(/[^A-Za-z0-9._-]/g, '');
      saveBlob(blob, `${safeName}.pdf`);
    });

  const handleCreatePaymentReceipt = (paymentId: string) =>
    runOnce(`pay-${paymentId}`, async () => {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const doc = await issuePaymentReceipt(token, paymentId);
      await load();
      setOpenDocId(doc.id);
    });

  const handleCreateRefundReceipt = (refundId: string) =>
    runOnce(`ref-${refundId}`, async () => {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const doc = await issueRefundReceipt(token, refundId);
      await load();
      setOpenDocId(doc.id);
    });

  const handleIssueDraft = (docId: string) =>
    runOnce(`issue-${docId}`, async () => {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      await issueDraftDocument(token, docId);
      await load();
      setOpenDocId(docId);
    });

  const documents = data?.documents ?? [];
  const docsById = new Map(documents.map((d) => [d.id, d]));

  if (isLeaderOnly) {
    const receipts = documents.filter(
      (d) => d.kind === 'PAYMENT_RECEIPT' && d.state === 'ISSUED',
    );
    return (
      <section className="studio-card space-y-3" aria-label="Payment receipts">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-admin-gray-900">
          <FileText className="h-4 w-4 text-admin-gray-600" aria-hidden="true" />
          <span>Payment receipts</span>
        </h3>
        {isLoading && <p aria-busy="true" className="text-sm text-admin-gray-500">Loading receipts…</p>}
        {error && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void load()}
              className="min-h-[44px] rounded-lg border border-rose-300 bg-white px-3 text-xs font-semibold"
            >
              Retry
            </button>
          </div>
        )}
        {actionError && (
          <p role="alert" className="rounded-xl bg-rose-50 p-2.5 text-sm text-rose-800">
            {actionError}
          </p>
        )}
        {!isLoading && !error && receipts.length === 0 && (
          <p className="text-sm text-admin-gray-500">No issued payment receipts yet.</p>
        )}
        {!isLoading && !error && receipts.length > 0 && (
          <ul className="divide-y divide-admin-gray-100 rounded-xl border border-admin-gray-200 px-3">
            {receipts.map((doc) => (
              <li key={doc.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <p className="font-mono text-sm font-semibold text-admin-gray-900">
                    {doc.number}
                  </p>
                  <p className="font-mono text-xs text-admin-gray-500 tabular-nums">
                    {formatPaise(doc.amountPaise)}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busyId === `dl-${doc.id}`}
                  onClick={() => void handleLeaderDownload(doc)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-admin-green-700 bg-white px-3 text-xs font-semibold text-admin-green-800 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{busyId === `dl-${doc.id}` ? 'Downloading…' : 'Download'}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  }

  const liveInvoice = documents.find(
    (d) => d.kind === 'INVOICE' && d.state !== 'VOID',
  );
  const voidDocs = documents.filter((d) => d.state === 'VOID');

  return (
    <section className="studio-card space-y-4" aria-label="Invoices and receipts">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-admin-gray-900">
          <FileText className="h-4 w-4 text-admin-gray-600" aria-hidden="true" />
          <span>Invoices &amp; receipts</span>
        </h3>
      </div>

      {isLoading && (
        <p aria-busy="true" className="text-sm text-admin-gray-500">
          Loading documents…
        </p>
      )}
      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="min-h-[44px] rounded-lg border border-rose-300 bg-white px-3 text-xs font-semibold"
          >
            Retry
          </button>
        </div>
      )}
      {actionError && (
        <p role="alert" className="rounded-xl bg-rose-50 p-2.5 text-sm text-rose-800">
          {actionError}
        </p>
      )}

      {!isLoading && !error && data && (
        <>
          {/* Invoice */}
          <div className="space-y-2 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-admin-gray-500">
              Invoice
            </p>
            {liveInvoice ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-admin-gray-900">
                      {liveInvoice.number ?? 'Draft invoice'}
                    </span>
                    <span className={billingStateBadgeClass(liveInvoice.state)}>
                      {billingStateLabel(liveInvoice.state)}
                    </span>
                  </div>
                  <p className="font-mono text-xs text-admin-gray-600 tabular-nums">
                    {formatPaise(liveInvoice.amountPaise)}
                  </p>
                  {liveInvoice.isOutdated && (
                    <p className="flex items-center gap-1 text-xs font-medium text-amber-800">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      Booking changed since this was issued
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {liveInvoice.state === 'DRAFT' && (
                    <button
                      type="button"
                      disabled={busyId === `issue-${liveInvoice.id}`}
                      onClick={() => void handleIssueDraft(liveInvoice.id)}
                      className="min-h-[44px] rounded-xl bg-admin-green-700 px-3 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {busyId === `issue-${liveInvoice.id}` ? 'Issuing…' : 'Issue draft'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setOpenDocId(liveInvoice.id)}
                    className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-800"
                  >
                    Open
                  </button>
                </div>
              </div>
            ) : data.canInvoice ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-admin-gray-600">No invoice issued yet.</p>
                <button
                  type="button"
                  onClick={() => setIssueOpen(true)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-admin-green-700 px-3.5 text-xs font-semibold text-white"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Issue invoice</span>
                </button>
              </div>
            ) : (
              <p className="text-sm text-admin-gray-600">
                {data.cannotInvoiceReason ?? 'An invoice cannot be issued for this booking right now.'}
              </p>
            )}
          </div>

          {/* Payment receipts */}
          <div className="space-y-2">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-admin-gray-500">
              Payment receipts
            </p>
            {data.payments.length === 0 ? (
              <p className="text-sm text-admin-gray-500">No captured payments eligible for a receipt.</p>
            ) : (
              <ul className="divide-y divide-admin-gray-100 rounded-xl border border-admin-gray-200 px-3">
                {data.payments.map((p) => {
                  const existing = p.liveDocumentId ? docsById.get(p.liveDocumentId) : undefined;
                  return (
                    <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-admin-gray-900">
                          {billingPurposeLabel(p.purpose)} ·{' '}
                          <span className="font-mono tabular-nums">{formatPaise(p.amountPaise)}</span>
                        </p>
                        <p className="font-mono text-xs text-admin-gray-500">
                          {p.method}
                          {p.capturedAt ? ` · ${formatDateTimeIst(p.capturedAt)}` : ''}
                        </p>
                      </div>
                      {existing ? (
                        <button
                          type="button"
                          onClick={() => setOpenDocId(existing.id)}
                          className="min-h-[44px] rounded-xl border border-admin-green-200 bg-admin-green-50 px-3 font-mono text-xs font-semibold text-admin-green-800"
                        >
                          {existing.number ?? 'Open receipt'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === `pay-${p.id}`}
                          onClick={() => void handleCreatePaymentReceipt(p.id)}
                          className="min-h-[44px] rounded-xl border border-admin-green-700 bg-white px-3 text-xs font-semibold text-admin-green-800 disabled:opacity-50"
                        >
                          {busyId === `pay-${p.id}` ? 'Creating…' : 'Create receipt'}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Refund receipts */}
          {data.refunds.length > 0 && (
            <div className="space-y-2">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-admin-gray-500">
                Refund receipts
              </p>
              <ul className="divide-y divide-admin-gray-100 rounded-xl border border-admin-gray-200 px-3">
                {data.refunds.map((r) => {
                  const existing = r.liveDocumentId ? docsById.get(r.liveDocumentId) : undefined;
                  return (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-admin-gray-900">
                          Refund ·{' '}
                          <span className="font-mono tabular-nums">{formatPaise(r.amountPaise)}</span>
                        </p>
                        <p className="font-mono text-xs text-admin-gray-500">
                          {r.reason || 'Processed refund'}
                          {r.processedAt ? ` · ${formatDateTimeIst(r.processedAt)}` : ''}
                        </p>
                      </div>
                      {existing ? (
                        <button
                          type="button"
                          onClick={() => setOpenDocId(existing.id)}
                          className="min-h-[44px] rounded-xl border border-admin-green-200 bg-admin-green-50 px-3 font-mono text-xs font-semibold text-admin-green-800"
                        >
                          {existing.number ?? 'Open receipt'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === `ref-${r.id}`}
                          onClick={() => void handleCreateRefundReceipt(r.id)}
                          className="min-h-[44px] rounded-xl border border-admin-green-700 bg-white px-3 text-xs font-semibold text-admin-green-800 disabled:opacity-50"
                        >
                          {busyId === `ref-${r.id}` ? 'Creating…' : 'Create receipt'}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* Voided history */}
          {voidDocs.length > 0 && (
            <div className="space-y-2 border-t border-admin-gray-100 pt-3">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-admin-gray-500">
                Voided documents
              </p>
              <ul className="divide-y divide-admin-gray-100">
                {voidDocs.map((doc) => (
                  <li key={doc.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-xs">
                    <span className="font-mono text-admin-gray-600">
                      {doc.number ?? billingKindLabel(doc.kind)} ({billingKindLabel(doc.kind)})
                    </span>
                    <button
                      type="button"
                      onClick={() => setOpenDocId(doc.id)}
                      className="min-h-[44px] md:min-h-0 font-semibold text-admin-gray-700 underline underline-offset-2"
                    >
                      View
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {issueOpen && (
        <IssueInvoiceDialog
          bookingId={bookingId}
          bookingReference={bookingReference}
          getToken={getToken}
          meta={meta}
          canManageBilling={canManageBilling}
          onClose={() => setIssueOpen(false)}
          onIssued={(doc) => {
            setIssueOpen(false);
            void load();
            setOpenDocId(doc.id);
          }}
          onDraftExists={() => {
            setIssueOpen(false);
            void runOnce('open-draft', async () => {
              const token = await getToken();
              if (!token) throw new Error('Administrator session expired.');
              const fresh = await fetchBookingDocuments(token, bookingId);
              setData(fresh);
              const draft = fresh.documents.find(
                (d) => d.kind === 'INVOICE' && d.state === 'DRAFT',
              );
              if (draft) setOpenDocId(draft.id);
            });
          }}
        />
      )}

      {openDocId && (
        <DocumentDrawer
          docId={openDocId}
          getToken={getToken}
          meta={meta}
          canManageBilling={canManageBilling}
          onClose={() => setOpenDocId(null)}
          onChanged={() => void load()}
          onOpenDocument={(id) => setOpenDocId(id)}
        />
      )}
    </section>
  );
}
