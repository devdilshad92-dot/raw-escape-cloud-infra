import {
  AlertTriangle,
  Copy,
  Download,
  FileCheck,
  Link2Off,
  MessageCircle,
  Printer,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../../hooks/useFocusTrap';
import {
  correctBillingInvoice,
  deleteDraftDocument,
  downloadBillingDocumentPdf,
  fetchBillingDocumentDetail,
  issueDraftDocument,
  shareBillingDocument,
  unshareBillingDocument,
  voidBillingDocument,
} from '../../../services/billingApi';
import type {
  BillingDocumentDetailResponse,
  BillingDocumentItem,
  BillingMetaResponse,
  TaxTreatment,
} from '../../../types/billing';
import { formatDateTimeIst, formatIsoDate } from '../../../utils/batchLifecycle';
import {
  billingAuditActionLabel,
  billingKindLabel,
  billingPaymentBadgeClass,
  billingPaymentStatusLabel,
  billingPurposeLabel,
  billingStateBadgeClass,
  billingStateLabel,
  isTaxReviewRequiredError,
  openPdfInNewTab,
} from '../../../utils/billingLabels';
import { saveBlob } from '../../../utils/download';
import { formatPaise } from '../../../utils/financeLedger';
import { buildWhatsAppSendUrl } from '../../../utils/messageTemplates';

interface DocumentDrawerProps {
  docId: string;
  getToken: () => Promise<string | null>;
  meta: BillingMetaResponse | null;
  canManageBilling: boolean;
  onClose: () => void;
  onChanged: (updated?: BillingDocumentItem) => void;
  onOpenDocument?: (docId: string) => void;
  onOpenBooking?: (bookingId: string) => void;
}

const INPUT_CLASS =
  'min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-600/30';

export function DocumentDrawer({
  docId,
  getToken,
  meta,
  canManageBilling,
  onClose,
  onChanged,
  onOpenDocument,
  onOpenBooking,
}: DocumentDrawerProps) {
  const drawerRef = useRef<HTMLDivElement>(null);
  const headingId = useId();
  useFocusTrap(true, drawerRef, onClose);

  const [detail, setDetail] = useState<BillingDocumentDetailResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [actionBusy, setActionBusy] = useState(false);
  const busyRef = useRef(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);

  // Void form state
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');

  // Correct form state
  const [correctOpen, setCorrectOpen] = useState(false);
  const [correctReason, setCorrectReason] = useState('');
  const [correctPos, setCorrectPos] = useState('');
  const [correctGstin, setCorrectGstin] = useState('');
  const [correctLegalName, setCorrectLegalName] = useState('');
  const [correctAddress, setCorrectAddress] = useState('');
  const [correctNeedsReview, setCorrectNeedsReview] = useState(false);
  const [correctTreatment, setCorrectTreatment] = useState<TaxTreatment>('GST');
  const [correctTaxNote, setCorrectTaxNote] = useState('');

  const seqRef = useRef(0);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const seq = seqRef.current + 1;
      seqRef.current = seq;
      setIsLoading(true);
      setLoadError(null);
      try {
        const token = await getToken();
        if (!token || signal?.aborted || seq !== seqRef.current) return;
        const data = await fetchBillingDocumentDetail(token, docId, signal);
        if (signal?.aborted || seq !== seqRef.current) return;
        setDetail(data);
        const snapTax = data.snapshot?.tax;
        const snapCust = data.snapshot?.customer;
        setCorrectPos(snapTax?.place_of_supply ?? '');
        setCorrectGstin(snapTax?.customer_gstin ?? snapCust?.gstin ?? '');
        setCorrectLegalName(snapTax?.customer_legal_name ?? snapCust?.legal_name ?? '');
        setCorrectAddress(snapTax?.customer_address ?? snapCust?.address ?? '');
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== seqRef.current) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load document.');
      } finally {
        if (!signal?.aborted && seq === seqRef.current) setIsLoading(false);
      }
    },
    [docId, getToken],
  );

  useEffect(() => {
    setVoidOpen(false);
    setVoidReason('');
    setCorrectOpen(false);
    setCorrectReason('');
    setCorrectNeedsReview(false);
    setCorrectTaxNote('');
    setActionError(null);
    setActionMessage(null);
    setShareUrl(null);
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [docId, load]);

  const runAction = async (fn: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setActionBusy(true);
    setActionError(null);
    setActionMessage(null);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      busyRef.current = false;
      setActionBusy(false);
    }
  };

  const item = detail?.item ?? null;
  const customerPhone =
    item && item.state !== 'DRAFT' ? detail?.snapshot?.customer?.phone?.trim() || null : null;
  const gstActive = Boolean(meta?.gstActive);

  const handleDownload = () =>
    runAction(async () => {
      if (!item) return;
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const blob = await downloadBillingDocumentPdf(token, item.id);
      const safeName = (item.number ?? `draft-${item.bookingReference}`).replace(/[^A-Za-z0-9._-]/g, '');
      saveBlob(blob, `${safeName}.pdf`);
    });

  const handlePreview = () =>
    runAction(async () => {
      if (!item) return;
      await openPdfInNewTab(async () => {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired.');
        return downloadBillingDocumentPdf(token, item.id);
      });
    });

  /**
   * The server keeps only a hash of the link, so a link made earlier cannot be shown again and
   * making a new one switches the old one off. Reuse this drawer's link; otherwise ask first.
   */
  const confirmReplacingLink = () =>
    Boolean(shareUrl) ||
    !item?.isShared ||
    window.confirm(
      'A link for this document was already shared. A new link will turn the old one off. Continue?',
    );

  const getShareUrl = async (): Promise<string> => {
    if (shareUrl) return shareUrl;
    const token = await getToken();
    if (!token) throw new Error('Administrator session expired.');
    const res = await shareBillingDocument(token, docId);
    const fullUrl = `${window.location.origin}${res.path}`;
    setShareUrl(fullUrl);
    setDetail((prev) =>
      prev
        ? { ...prev, item: { ...prev.item, isShared: true, shareExpiresAt: res.expiresAt } }
        : prev,
    );
    onChanged();
    return fullUrl;
  };

  const handleCopyLink = () => {
    if (!item || !confirmReplacingLink()) return;
    void runAction(async () => {
      const fullUrl = await getShareUrl();
      try {
        await navigator.clipboard.writeText(fullUrl);
        setActionMessage('Share link copied.');
      } catch {
        setActionMessage('Share link created. Copy it below.');
      }
    });
  };

  const handleShareWhatsApp = async () => {
    if (!item || !customerPhone || busyRef.current || !confirmReplacingLink()) return;
    // Open the tab synchronously during the click so mobile browsers allow it.
    const win = window.open('', '_blank');
    if (!win) {
      setActionError('Allow pop-ups for this site to share on WhatsApp.');
      return;
    }
    win.opener = null;
    busyRef.current = true;
    setActionBusy(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const fullUrl = await getShareUrl();
      const docLabel = item.number ?? billingKindLabel(item.kind);
      const text = `Here is your ${billingKindLabel(item.kind).toLowerCase()} ${docLabel} for ${item.tripTitle}: ${fullUrl}`;
      win.location.href = buildWhatsAppSendUrl(customerPhone, text);
      setActionMessage('WhatsApp opened with the share link.');
    } catch (err) {
      win.close();
      setActionError(err instanceof Error ? err.message : 'Unable to share on WhatsApp.');
    } finally {
      busyRef.current = false;
      setActionBusy(false);
    }
  };

  const handleUnshare = () =>
    runAction(async () => {
      if (!item) return;
      if (!window.confirm('Turn off this share link? Anyone with the old link will no longer be able to open it.')) {
        return;
      }
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      await unshareBillingDocument(token, item.id);
      setShareUrl(null);
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              item: { ...prev.item, isShared: false, shareExpiresAt: null },
            }
          : prev,
      );
      setActionMessage('Share link turned off.');
      onChanged();
    });

  const handleIssueDraft = () =>
    runAction(async () => {
      if (!item) return;
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const updated = await issueDraftDocument(token, item.id);
      setActionMessage(`Issued ${updated.number ?? 'document'}.`);
      await load();
      onChanged(updated);
    });

  const handleDeleteDraft = () =>
    runAction(async () => {
      if (!item) return;
      if (!window.confirm('Delete this draft invoice? This cannot be undone.')) return;
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      await deleteDraftDocument(token, item.id);
      onChanged();
      onClose();
    });

  const handleVoidSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!item) return;
    const reason = voidReason.trim();
    if (reason.length < 5) {
      setActionError('Enter a reason of at least 5 characters.');
      return;
    }
    if (!window.confirm(`Void ${item.number ?? 'this document'}? The document number stays used and any share link turns off.`)) {
      return;
    }
    void runAction(async () => {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const updated = await voidBillingDocument(token, item.id, { reason });
      setVoidOpen(false);
      setVoidReason('');
      setShareUrl(null);
      setActionMessage('Document voided.');
      await load();
      onChanged(updated);
    });
  };

  const handleCorrectSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!item) return;
    const reason = correctReason.trim();
    if (reason.length < 5) {
      setActionError('Enter a reason of at least 5 characters.');
      return;
    }
    const useGstFields = gstActive && (!correctNeedsReview || correctTreatment === 'GST');
    if (useGstFields && !correctPos) {
      setActionError('Select a place of supply.');
      return;
    }
    if (correctNeedsReview && !correctTaxNote.trim()) {
      setActionError('Add a note explaining the chosen tax treatment.');
      return;
    }
    void runAction(async () => {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      try {
        const replacement = await correctBillingInvoice(token, item.id, {
          reason,
          ...(useGstFields
            ? {
                placeOfSupply: correctPos,
                customerGstin: correctGstin.trim() || null,
                customerLegalName: correctLegalName.trim() || null,
                customerAddress: correctAddress.trim() || null,
              }
            : {}),
          ...(correctNeedsReview
            ? { taxTreatment: correctTreatment, taxNote: correctTaxNote.trim() }
            : {}),
        });
        setCorrectOpen(false);
        setCorrectReason('');
        setCorrectNeedsReview(false);
        setCorrectTaxNote('');
        setActionMessage(`Issued replacement invoice ${replacement.number ?? ''}.`);
        onChanged(replacement);
        onOpenDocument?.(replacement.id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to correct invoice.';
        if (isTaxReviewRequiredError(msg)) {
          setCorrectNeedsReview(true);
        }
        throw err;
      }
    });
  };

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-[60] flex justify-end bg-admin-gray-900/50 backdrop-blur-sm"
      role="presentation"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex h-[100dvh] w-full flex-col bg-admin-gray-50 shadow-2xl sm:max-w-xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-admin-gray-200 bg-white px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gray-500">
              {item ? billingKindLabel(item.kind) : 'Billing document'}
            </p>
            <h2
              id={headingId}
              className="mt-0.5 font-admin-display text-lg font-semibold text-admin-gray-900 break-all"
            >
              {item?.number ?? (item?.state === 'DRAFT' ? 'Draft invoice' : 'Document')}
            </h2>
            {item && (
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <span className={billingStateBadgeClass(item.state)}>
                  Document: {billingStateLabel(item.state)}
                </span>
                <span className={billingPaymentBadgeClass(item.paymentStatus)}>
                  Payment: {billingPaymentStatusLabel(item.paymentStatus)}
                </span>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close document details"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-4 sm:p-5">
          {isLoading && (
            <p aria-busy="true" className="text-sm text-admin-gray-500">
              Loading document…
            </p>
          )}
          {loadError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"
            >
              <span>{loadError}</span>
              <button
                type="button"
                onClick={() => void load()}
                className="min-h-[44px] rounded-lg border border-rose-300 bg-white px-3 text-xs font-semibold"
              >
                Retry
              </button>
            </div>
          )}
          {actionMessage && (
            <p
              role="status"
              className="rounded-xl border border-admin-green-200 bg-admin-green-50 px-3.5 py-2.5 text-sm text-admin-green-800"
            >
              {actionMessage}
            </p>
          )}
          {actionError && (
            <p
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800"
            >
              {actionError}
            </p>
          )}

          {item && !isLoading && (
            <>
              {item.isOutdated && (
                <div
                  role="note"
                  className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Booking changed since this was issued.</span>
                </div>
              )}

              {/* Actions */}
              <section className="studio-card space-y-3" aria-label="Document actions">
                <h3 className="text-sm font-semibold text-admin-gray-900">Actions</h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleDownload()}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-admin-green-700 px-3 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>Download PDF</span>
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handlePreview()}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-gray-800 disabled:opacity-50"
                  >
                    <Printer className="h-4 w-4" aria-hidden="true" />
                    <span>Preview / Print</span>
                  </button>

                  {item.state === 'ISSUED' && (
                    <>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={handleCopyLink}
                        className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-gray-800 disabled:opacity-50"
                      >
                        <Copy className="h-4 w-4" aria-hidden="true" />
                        <span>Copy link</span>
                      </button>
                      {customerPhone && (
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => void handleShareWhatsApp()}
                          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-admin-green-300 bg-admin-green-50 px-3 text-sm font-semibold text-admin-green-800 disabled:opacity-50"
                        >
                          <MessageCircle className="h-4 w-4" aria-hidden="true" />
                          <span>Share on WhatsApp</span>
                        </button>
                      )}
                      {item.isShared && (
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => void handleUnshare()}
                          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 text-sm font-semibold text-amber-900 disabled:opacity-50 sm:col-span-2"
                        >
                          <Link2Off className="h-4 w-4" aria-hidden="true" />
                          <span>Turn off link</span>
                        </button>
                      )}
                    </>
                  )}

                  {item.state === 'DRAFT' && (
                    <>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void handleIssueDraft()}
                        className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-admin-green-700 px-3 text-sm font-semibold text-white disabled:opacity-50"
                      >
                        <FileCheck className="h-4 w-4" aria-hidden="true" />
                        <span>Issue</span>
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void handleDeleteDraft()}
                        className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 text-sm font-semibold text-rose-800 disabled:opacity-50"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                        <span>Delete draft</span>
                      </button>
                    </>
                  )}

                  {canManageBilling && item.state === 'ISSUED' && (
                    <>
                      {item.kind === 'INVOICE' && (
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => {
                            setCorrectOpen((v) => !v);
                            setVoidOpen(false);
                          }}
                          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-gray-800 disabled:opacity-50"
                        >
                          <RefreshCw className="h-4 w-4" aria-hidden="true" />
                          <span>{correctOpen ? 'Cancel correction' : 'Correct'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => {
                          setVoidOpen((v) => !v);
                          setCorrectOpen(false);
                        }}
                        className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 text-sm font-semibold text-rose-800 disabled:opacity-50"
                      >
                        <span>{voidOpen ? 'Cancel void' : 'Void'}</span>
                      </button>
                    </>
                  )}
                </div>

                {item.isShared && item.shareExpiresAt && (
                  <p className="font-mono text-xs text-admin-gray-600">
                    Share link active · expires {formatDateTimeIst(item.shareExpiresAt)}
                  </p>
                )}

                {shareUrl && (
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-semibold text-admin-gray-600">Share link</span>
                    <input
                      type="text"
                      readOnly
                      value={shareUrl}
                      onFocus={(e) => e.currentTarget.select()}
                      className={`${INPUT_CLASS} font-mono text-xs`}
                    />
                  </label>
                )}

                {voidOpen && (
                  <form
                    onSubmit={handleVoidSubmit}
                    className="space-y-3 rounded-xl border border-rose-200 bg-rose-50/70 p-3"
                  >
                    <p className="text-xs text-rose-900">
                      Voiding keeps this document number used and turns off any share link.
                    </p>
                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-semibold text-rose-900">
                        Reason (min 5 characters)
                      </span>
                      <input
                        type="text"
                        required
                        minLength={5}
                        maxLength={300}
                        value={voidReason}
                        onChange={(e) => setVoidReason(e.target.value)}
                        className={INPUT_CLASS}
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={actionBusy}
                      className="min-h-[44px] w-full rounded-xl bg-red-600 px-4 text-sm font-semibold text-white disabled:opacity-50"
                    >
                      {actionBusy ? 'Voiding…' : 'Confirm void'}
                    </button>
                  </form>
                )}

                {correctOpen && (
                  <form
                    onSubmit={handleCorrectSubmit}
                    className="space-y-3 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3"
                  >
                    <p className="text-xs text-admin-gray-700">
                      Voids this invoice and issues a replacement with the next number in one step.
                    </p>
                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-semibold text-admin-gray-800">
                        Reason (min 5 characters)
                      </span>
                      <input
                        type="text"
                        required
                        minLength={5}
                        maxLength={300}
                        value={correctReason}
                        onChange={(e) => setCorrectReason(e.target.value)}
                        className={INPUT_CLASS}
                      />
                    </label>

                    {correctNeedsReview && (
                      <fieldset className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3">
                        <legend className="text-xs font-semibold text-amber-950">
                          Accounting review required
                        </legend>
                        <div className="flex flex-col gap-2">
                          <label className="studio-raw flex min-h-[44px] items-center gap-2 text-sm text-amber-950">
                            <input
                              type="radio"
                              name="correct-tax-treatment"
                              checked={correctTreatment === 'GST'}
                              onChange={() => setCorrectTreatment('GST')}
                            />
                            Apply GST
                          </label>
                          <label className="studio-raw flex min-h-[44px] items-center gap-2 text-sm text-amber-950">
                            <input
                              type="radio"
                              name="correct-tax-treatment"
                              checked={correctTreatment === 'NON_GST'}
                              onChange={() => setCorrectTreatment('NON_GST')}
                            />
                            Issue without GST
                          </label>
                        </div>
                        <label className="flex flex-col gap-1">
                          <span className="text-xs font-semibold text-amber-950">
                            Review note (required)
                          </span>
                          <input
                            type="text"
                            required
                            maxLength={500}
                            value={correctTaxNote}
                            onChange={(e) => setCorrectTaxNote(e.target.value)}
                            className={INPUT_CLASS}
                          />
                        </label>
                      </fieldset>
                    )}

                    {gstActive && (!correctNeedsReview || correctTreatment === 'GST') && (
                      <div className="space-y-2">
                        <label className="flex flex-col gap-1">
                          <span className="text-xs font-semibold text-admin-gray-800">
                            Place of supply
                          </span>
                          <select
                            required
                            value={correctPos}
                            onChange={(e) => setCorrectPos(e.target.value)}
                            className={INPUT_CLASS}
                          >
                            <option value="">Select state…</option>
                            {(meta?.states ?? []).map((s) => (
                              <option key={s.code} value={s.code}>
                                {s.code} — {s.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-xs font-semibold text-admin-gray-800">
                            Customer GSTIN (optional)
                          </span>
                          <input
                            type="text"
                            maxLength={15}
                            value={correctGstin}
                            onChange={(e) => setCorrectGstin(e.target.value.toUpperCase())}
                            className={`${INPUT_CLASS} font-mono uppercase`}
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-xs font-semibold text-admin-gray-800">
                            Customer legal name (optional)
                          </span>
                          <input
                            type="text"
                            maxLength={200}
                            value={correctLegalName}
                            onChange={(e) => setCorrectLegalName(e.target.value)}
                            className={INPUT_CLASS}
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-xs font-semibold text-admin-gray-800">
                            Customer address (optional)
                          </span>
                          <textarea
                            rows={2}
                            maxLength={500}
                            value={correctAddress}
                            onChange={(e) => setCorrectAddress(e.target.value)}
                            className="w-full rounded-xl border border-admin-gray-300 bg-white px-3 py-2 text-base text-admin-gray-900"
                          />
                        </label>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={actionBusy}
                      className="min-h-[44px] w-full rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white disabled:opacity-50"
                    >
                      {actionBusy ? 'Issuing replacement…' : 'Issue replacement invoice'}
                    </button>
                  </form>
                )}
              </section>

              {/* Summary details */}
              <section className="studio-card space-y-3">
                <h3 className="text-sm font-semibold text-admin-gray-900">Document details</h3>
                <dl className="grid grid-cols-1 gap-2.5 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs text-admin-gray-500">Customer</dt>
                    <dd className="font-medium text-admin-gray-900">{item.customerName}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-admin-gray-500">Booking</dt>
                    <dd className="font-mono text-xs text-admin-gray-900">
                      {onOpenBooking ? (
                        <button
                          type="button"
                          onClick={() => onOpenBooking(item.bookingId)}
                          className="min-h-[44px] md:min-h-0 font-mono text-admin-green-800 underline underline-offset-2"
                        >
                          {item.bookingReference}
                        </button>
                      ) : (
                        item.bookingReference
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-admin-gray-500">Trip &amp; batch</dt>
                    <dd className="text-admin-gray-900">
                      {item.tripTitle} ({item.batchCode})
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-admin-gray-500">Amount</dt>
                    <dd className="font-mono font-semibold tabular-nums text-admin-gray-900">
                      {formatPaise(item.amountPaise)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-admin-gray-500">Issue date</dt>
                    <dd className="font-mono text-xs text-admin-gray-900 tabular-nums">
                      {item.issueDate ? formatIsoDate(item.issueDate) : 'Not issued'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-admin-gray-500">Created</dt>
                    <dd className="font-mono text-xs text-admin-gray-900 tabular-nums">
                      {formatDateTimeIst(item.createdAt)}
                    </dd>
                  </div>
                  {item.isGst && (
                    <>
                      <div>
                        <dt className="text-xs text-admin-gray-500">Taxable value</dt>
                        <dd className="font-mono text-xs tabular-nums text-admin-gray-900">
                          {formatPaise(item.taxablePaise)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-admin-gray-500">Tax</dt>
                        <dd className="font-mono text-xs tabular-nums text-admin-gray-900">
                          {item.igstPaise > 0
                            ? `IGST ${formatPaise(item.igstPaise)}`
                            : `CGST ${formatPaise(item.cgstPaise)} · ${detail?.snapshot?.tax?.sgst_label ?? 'SGST'} ${formatPaise(item.sgstPaise)}`}
                        </dd>
                      </div>
                    </>
                  )}
                  {item.replacesNumber && (
                    <div>
                      <dt className="text-xs text-admin-gray-500">Replaces</dt>
                      <dd>
                        {item.replacesDocumentId && onOpenDocument ? (
                          <button
                            type="button"
                            onClick={() => onOpenDocument(item.replacesDocumentId!)}
                            className="font-mono text-xs text-admin-green-800 underline underline-offset-2"
                          >
                            {item.replacesNumber}
                          </button>
                        ) : (
                          <span className="font-mono text-xs text-admin-gray-900">
                            {item.replacesNumber}
                          </span>
                        )}
                      </dd>
                    </div>
                  )}
                  {item.replacedByNumber && (
                    <div>
                      <dt className="text-xs text-admin-gray-500">Replaced by</dt>
                      <dd className="font-mono text-xs text-admin-gray-900">
                        {item.replacedByNumber}
                      </dd>
                    </div>
                  )}
                  {item.voidReason && (
                    <div className="sm:col-span-2">
                      <dt className="text-xs text-admin-gray-500">Void reason</dt>
                      <dd className="text-sm text-rose-800">
                        {item.voidReason}
                        {item.voidedAt ? ` (${formatDateTimeIst(item.voidedAt)})` : ''}
                      </dd>
                    </div>
                  )}
                </dl>
              </section>

              {/* Payment & refund history */}
              <section className="studio-card space-y-3">
                <h3 className="text-sm font-semibold text-admin-gray-900">Payment history</h3>
                {(detail?.payments ?? []).length === 0 ? (
                  <p className="text-sm text-admin-gray-500">No captured payments.</p>
                ) : (
                  <ul className="divide-y divide-admin-gray-100">
                    {(detail?.payments ?? []).map((p) => (
                      <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-admin-gray-900">
                            {billingPurposeLabel(p.purpose)} · {p.method}
                          </p>
                          <p className="font-mono text-xs text-admin-gray-500">
                            {p.reference}
                            {p.capturedAt ? ` · ${formatDateTimeIst(p.capturedAt)}` : ''}
                          </p>
                        </div>
                        <span className="font-mono text-sm font-semibold tabular-nums text-admin-gray-900">
                          {formatPaise(p.amountPaise)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                {(detail?.refunds ?? []).length > 0 && (
                  <div className="border-t border-admin-gray-100 pt-3">
                    <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-admin-gray-500">
                      Refunds
                    </h4>
                    <ul className="divide-y divide-admin-gray-100">
                      {(detail?.refunds ?? []).map((r) => (
                        <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                          <div className="min-w-0">
                            <p className="text-sm text-admin-gray-900">
                              {r.reason || 'Refund'}
                            </p>
                            <p className="font-mono text-xs text-admin-gray-500">
                              {r.reference ?? 'Offline refund'}
                              {r.processedAt ? ` · ${formatDateTimeIst(r.processedAt)}` : ''}
                            </p>
                          </div>
                          <span className="font-mono text-sm font-semibold tabular-nums text-rose-800">
                            −{formatPaise(r.amountPaise)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>

              {/* Audit history */}
              <section className="studio-card space-y-3">
                <h3 className="text-sm font-semibold text-admin-gray-900">History</h3>
                {(detail?.auditHistory ?? []).length === 0 ? (
                  <p className="text-sm text-admin-gray-500">No history recorded yet.</p>
                ) : (
                  <ol className="divide-y divide-admin-gray-100">
                    {(detail?.auditHistory ?? []).map((entry, idx) => (
                      <li key={`${entry.at}-${entry.action}-${idx}`} className="py-2 space-y-0.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-medium text-admin-gray-900">
                            {billingAuditActionLabel(entry.action)}
                          </span>
                          <time className="font-mono text-xs text-admin-gray-500 tabular-nums">
                            {formatDateTimeIst(entry.at)}
                          </time>
                        </div>
                        {entry.adminName && (
                          <p className="text-xs text-admin-gray-500">By {entry.adminName}</p>
                        )}
                        {entry.reason && (
                          <p className="text-xs text-admin-gray-700">{entry.reason}</p>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
