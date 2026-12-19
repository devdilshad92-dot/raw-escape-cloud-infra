import { Eye, FileCheck, FilePlus2, X } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../../hooks/useFocusTrap';
import {
  issueBookingInvoice,
  previewBookingInvoicePdf,
} from '../../../services/billingApi';
import type {
  BillingDocumentItem,
  BillingMetaResponse,
  InvoiceIssueRequest,
  TaxTreatment,
} from '../../../types/billing';
import {
  isDraftExistsError,
  isTaxReviewRequiredError,
  openPdfInNewTab,
} from '../../../utils/billingLabels';

interface IssueInvoiceDialogProps {
  bookingId: string;
  bookingReference: string;
  getToken: () => Promise<string | null>;
  meta: BillingMetaResponse | null;
  canManageBilling: boolean;
  onClose: () => void;
  onIssued: (doc: BillingDocumentItem) => void;
  onDraftExists: () => void;
}

const INPUT_CLASS =
  'min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-600/30';

export function IssueInvoiceDialog({
  bookingId,
  bookingReference,
  getToken,
  meta,
  canManageBilling,
  onClose,
  onIssued,
  onDraftExists,
}: IssueInvoiceDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingId = useId();
  useFocusTrap(true, dialogRef, onClose);

  const gstActive = Boolean(meta?.gstActive);
  const [placeOfSupply, setPlaceOfSupply] = useState('');
  const [customerGstin, setCustomerGstin] = useState('');
  const [customerLegalName, setCustomerLegalName] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');

  const [reviewRequired, setReviewRequired] = useState(false);
  const [taxTreatment, setTaxTreatment] = useState<TaxTreatment>('GST');
  const [taxNote, setTaxNote] = useState('');

  const [busyAction, setBusyAction] = useState<'preview' | 'draft' | 'issue' | null>(null);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const showTaxFields = gstActive && (!reviewRequired || (canManageBilling && taxTreatment === 'GST'));

  const buildPayload = (asDraft: boolean): { ok: true; payload: InvoiceIssueRequest } | { ok: false; message: string } => {
    if (reviewRequired && canManageBilling && !taxNote.trim()) {
      return { ok: false, message: 'Add a note explaining the chosen tax treatment.' };
    }
    if (showTaxFields && !asDraft && !placeOfSupply) {
      return { ok: false, message: 'Select a place of supply before issuing.' };
    }
    const payload: InvoiceIssueRequest = { asDraft };
    if (showTaxFields) {
      payload.placeOfSupply = placeOfSupply || null;
      payload.customerGstin = customerGstin.trim() || null;
      payload.customerLegalName = customerLegalName.trim() || null;
      payload.customerAddress = customerAddress.trim() || null;
    }
    if (reviewRequired && canManageBilling) {
      payload.taxTreatment = taxTreatment;
      payload.taxNote = taxNote.trim();
    }
    return { ok: true, payload };
  };

  const handleApiError = (err: unknown) => {
    const msg = err instanceof Error ? err.message : 'Unable to process invoice.';
    if (isDraftExistsError(msg)) {
      onDraftExists();
      return;
    }
    if (gstActive && isTaxReviewRequiredError(msg)) {
      setReviewRequired(true);
    }
    setError(msg);
  };

  const handlePreview = async () => {
    if (busyRef.current) return;
    const built = buildPayload(true);
    if (!built.ok) {
      setError(built.message);
      return;
    }
    busyRef.current = true;
    setBusyAction('preview');
    setError(null);
    try {
      await openPdfInNewTab(async () => {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired.');
        return previewBookingInvoicePdf(token, bookingId, built.payload);
      });
    } catch (err) {
      handleApiError(err);
    } finally {
      busyRef.current = false;
      setBusyAction(null);
    }
  };

  const handleSubmit = async (asDraft: boolean) => {
    if (busyRef.current) return;
    const built = buildPayload(asDraft);
    if (!built.ok) {
      setError(built.message);
      return;
    }
    busyRef.current = true;
    setBusyAction(asDraft ? 'draft' : 'issue');
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const doc = await issueBookingInvoice(token, bookingId, built.payload);
      onIssued(doc);
    } catch (err) {
      handleApiError(err);
    } finally {
      busyRef.current = false;
      setBusyAction(null);
    }
  };

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-[70] flex items-end justify-center bg-admin-gray-900/50 backdrop-blur-sm sm:items-center sm:p-4"
      role="presentation"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[100dvh] w-full flex-col rounded-t-3xl bg-white shadow-2xl sm:max-h-[90vh] sm:max-w-lg sm:rounded-3xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-admin-gray-200 px-5 py-4">
          <div className="min-w-0">
            <h2 id={headingId} className="font-admin-display text-lg font-semibold text-admin-gray-900">
              Issue invoice
            </h2>
            <p className="font-mono text-xs text-admin-gray-500">{bookingReference}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close issue invoice dialog"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {!gstActive && (
            <p className="text-sm text-admin-gray-600">
              Preview the invoice before saving a draft or issuing it with the next sequential number.
            </p>
          )}

          {reviewRequired && gstActive && (
            canManageBilling ? (
              <fieldset className="space-y-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5">
                <legend className="text-xs font-semibold text-amber-950">
                  Tax treatment review required
                </legend>
                <p className="text-xs text-amber-900">
                  This booking spans the effective date. Choose the confirmed treatment and record a note.
                </p>
                <div className="flex flex-col gap-1.5">
                  <label className="studio-raw flex min-h-[44px] items-center gap-2 text-sm text-amber-950">
                    <input
                      type="radio"
                      name="issue-tax-treatment"
                      checked={taxTreatment === 'GST'}
                      onChange={() => setTaxTreatment('GST')}
                    />
                    Apply GST
                  </label>
                  <label className="studio-raw flex min-h-[44px] items-center gap-2 text-sm text-amber-950">
                    <input
                      type="radio"
                      name="issue-tax-treatment"
                      checked={taxTreatment === 'NON_GST'}
                      onChange={() => setTaxTreatment('NON_GST')}
                    />
                    Issue without GST
                  </label>
                </div>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-semibold text-amber-950">
                    Note (required)
                  </span>
                  <input
                    type="text"
                    required
                    maxLength={500}
                    value={taxNote}
                    onChange={(e) => setTaxNote(e.target.value)}
                    placeholder="Who confirmed this treatment"
                    className={INPUT_CLASS}
                  />
                </label>
              </fieldset>
            ) : (
              <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-950">
                This booking needs accounting review before an invoice can be issued. Ask a finance manager or super admin to choose the treatment.
              </div>
            )
          )}

          {showTaxFields && (
            <div className="space-y-3">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-admin-gray-700">
                  Place of supply (required)
                </span>
                <select
                  required
                  value={placeOfSupply}
                  onChange={(e) => setPlaceOfSupply(e.target.value)}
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
                <span className="text-xs font-semibold text-admin-gray-700">
                  Customer GSTIN (optional)
                </span>
                <input
                  type="text"
                  maxLength={15}
                  value={customerGstin}
                  onChange={(e) => setCustomerGstin(e.target.value.toUpperCase())}
                  className={`${INPUT_CLASS} font-mono uppercase`}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-admin-gray-700">
                  Customer legal name (optional)
                </span>
                <input
                  type="text"
                  maxLength={200}
                  value={customerLegalName}
                  onChange={(e) => setCustomerLegalName(e.target.value)}
                  className={INPUT_CLASS}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-admin-gray-700">
                  Customer address (optional)
                </span>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={customerAddress}
                  onChange={(e) => setCustomerAddress(e.target.value)}
                  className="w-full rounded-xl border border-admin-gray-300 bg-white px-3 py-2 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-600/30"
                />
              </label>
            </div>
          )}

          {error && (
            <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
              {error}
            </p>
          )}
        </div>

        <footer className="flex flex-col gap-2 border-t border-admin-gray-200 px-5 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handlePreview()}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-800 disabled:opacity-50"
          >
            <Eye className="h-4 w-4" aria-hidden="true" />
            <span>{busyAction === 'preview' ? 'Opening…' : 'Preview'}</span>
          </button>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleSubmit(true)}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-admin-green-700 bg-white px-4 text-sm font-semibold text-admin-green-800 disabled:opacity-50"
          >
            <FilePlus2 className="h-4 w-4" aria-hidden="true" />
            <span>{busyAction === 'draft' ? 'Saving…' : 'Save draft'}</span>
          </button>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleSubmit(false)}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white disabled:opacity-50"
          >
            <FileCheck className="h-4 w-4" aria-hidden="true" />
            <span>{busyAction === 'issue' ? 'Issuing…' : 'Issue'}</span>
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
