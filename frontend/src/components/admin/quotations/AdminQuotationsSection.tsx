import {
  AlertCircle,
  Check,
  Download,
  ExternalLink,
  MessageCircle,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  downloadQuotationPdf,
  fetchQuotations,
  reviseQuotation,
  shareQuotation,
  transitionQuotationStatus,
  unshareQuotation,
} from '../../../services/customersApi';
import type { AdminBatch, AdminLead, AdminTrip } from '../../../types/admin';
import type { QuotationResponse, QuotationStatus } from '../../../types/customers';
import { formatIsoDate } from '../../../utils/batchLifecycle';
import { saveBlob } from '../../../utils/download';
import { statusBadgeClass } from '../AdminFormPrimitives';
import { formatInr, hasActiveLink } from './quotationDraft';
import { QuotationAnalyticsPanel } from './QuotationAnalyticsPanel';
import { QuotationCustomerPanel } from './QuotationCustomerPanel';
import { QuotationEditor } from './QuotationEditor';

interface AdminQuotationsSectionProps {
  trips: AdminTrip[];
  batches: AdminBatch[];
  getToken: () => Promise<string | null>;
  /** Open the WhatsApp Desk prefilled with this quotation's lead, batch and seats. */
  onOpenInDesk?: (quotation: QuotationResponse) => void;
  /** Open the bookings tab focused on the booking created from a quotation. */
  onOpenBooking?: (bookingId: string) => void;
  /** Optional lead passed in when "Create quote" is clicked from Leads. */
  prefillLead?: AdminLead | null;
  onConsumePrefillLead?: () => void;
}

const STATUS_FILTERS: Array<{ value: QuotationStatus | 'ALL'; label: string }> = [
  { value: 'ALL', label: 'All' },
  { value: 'DRAFT', label: 'Draft' },
  { value: 'SENT', label: 'Sent' },
  { value: 'ACCEPTED', label: 'Accepted' },
  { value: 'DECLINED', label: 'Declined' },
];

function buildWhatsAppHref(q: QuotationResponse, link: string | null): string {
  const digits = (q.customerPhone ?? '').replace(/\D+/g, '');
  const batchText = q.batchStartDate ? ` (${formatIsoDate(q.batchStartDate)})` : '';
  const text = [
    `Hi ${q.customerName.split(' ')[0]},`,
    `Here is your quotation ${q.reference} for ${q.tripTitle}${batchText}.`,
    q.options.length > 0 && !q.acceptedOptionKey
      ? `Seats: ${q.seatCount} | Packages: ${q.options
          .map((option) => `${option.name} ${formatInr(option.totalInr)}`)
          .join(', ')} | Valid until: ${formatIsoDate(q.validUntil)}.`
      : `Seats: ${q.seatCount} | Total: ${formatInr(q.totalInr)} | Valid until: ${formatIsoDate(q.validUntil)}.`,
    ...(link ? [`Read it, ask for changes or accept it here: ${link}`] : []),
    'Note: This quotation does not hold seats.',
  ].join('\n');
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/**
 * Quotations management inside the Leads / Sales workspace.
 */
export function AdminQuotationsSection({
  trips,
  batches,
  getToken,
  onOpenInDesk,
  onOpenBooking,
  prefillLead,
  onConsumePrefillLead,
}: AdminQuotationsSectionProps) {
  const headingId = useId();
  const [statusFilter, setStatusFilter] = useState<QuotationStatus | 'ALL'>('ALL');
  const [quotations, setQuotations] = useState<QuotationResponse[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingQuotation, setEditingQuotation] = useState<QuotationResponse | null>(null);
  const [editorLead, setEditorLead] = useState<AdminLead | null>(null);

  // Prompt shown right after opening WhatsApp on a DRAFT quotation.
  const [markSentPromptId, setMarkSentPromptId] = useState<string | null>(null);

  // Links are shown once by the server, so they live only in this screen's memory.
  const [links, setLinks] = useState<Record<string, string>>({});
  const [acceptPromptId, setAcceptPromptId] = useState<string | null>(null);
  const [acceptOption, setAcceptOption] = useState('');

  useEffect(() => {
    if (prefillLead) {
      setEditingQuotation(null);
      setEditorLead(prefillLead);
      setEditorOpen(true);
      onConsumePrefillLead?.();
    }
  }, [prefillLead, onConsumePrefillLead]);

  const requestSeqRef = useRef(0);
  const load = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const next = await fetchQuotations(
        token,
        statusFilter === 'ALL' ? {} : { status: statusFilter },
      );
      if (seq === requestSeqRef.current) setQuotations(next);
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setError(err instanceof Error ? err.message : 'Unable to load quotations.');
    } finally {
      if (seq === requestSeqRef.current) setIsLoading(false);
    }
  }, [getToken, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const replaceRow = (updated: QuotationResponse) =>
    setQuotations((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));

  const runFor = async (
    q: QuotationResponse,
    fallback: string,
    task: (token: string) => Promise<void>,
  ) => {
    setBusyId(q.id);
    setError(null);
    setStatusMessage(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      await task(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : fallback);
    } finally {
      setBusyId(null);
    }
  };

  const handleStatusTransition = (
    q: QuotationResponse,
    next: QuotationStatus,
    optionKey?: string,
  ) =>
    runFor(q, 'Unable to update quotation status.', async (token) => {
      const updated = await transitionQuotationStatus(token, q.id, next, optionKey);
      replaceRow(updated);
      setMarkSentPromptId(null);
      setAcceptPromptId(null);
      setStatusMessage(`${updated.reference} marked ${next.toLowerCase()}.`);
    });

  const createLink = async (token: string, q: QuotationResponse) => {
    const share = await shareQuotation(token, q.id);
    setLinks((prev) => ({ ...prev, [q.id]: `${window.location.origin}${share.path}` }));
    replaceRow({ ...q, shareExpiresAt: share.expiresAt });
    setStatusMessage(`Customer link ready for ${q.reference}.`);
  };

  const handleSendWithLink = (q: QuotationResponse) =>
    runFor(q, 'Unable to send quotation.', async (token) => {
      const sent = await transitionQuotationStatus(token, q.id, 'SENT');
      replaceRow(sent);
      if (hasActiveLink(sent)) {
        setStatusMessage(`${sent.reference} sent. The customer's link now shows this revision.`);
      } else {
        await createLink(token, sent);
      }
    });

  const handleRemoveLink = (q: QuotationResponse) =>
    runFor(q, 'Unable to turn off the link.', async (token) => {
      await unshareQuotation(token, q.id);
      setLinks((prev) => {
        const rest = { ...prev };
        delete rest[q.id];
        return rest;
      });
      replaceRow({ ...q, shareExpiresAt: null });
      setStatusMessage(`Customer link for ${q.reference} is off.`);
    });

  const handleRevise = (q: QuotationResponse) =>
    runFor(q, 'Unable to revise quotation.', async (token) => {
      const draft = await reviseQuotation(token, q.id);
      replaceRow(draft);
      setEditingQuotation(draft);
      setEditorLead(null);
      setEditorOpen(true);
    });

  const handleDownloadPdf = (q: QuotationResponse, revision?: number) =>
    runFor(q, 'Unable to download quotation PDF.', async (token) => {
      const blob = await downloadQuotationPdf(token, q.id, revision);
      saveBlob(blob, `quotation-${q.reference}${revision ? `-r${revision}` : ''}.pdf`);
    });

  const handleSendWhatsApp = (q: QuotationResponse) => {
    // Open synchronously before any await and without 'noopener', then clear opener.
    const popup = window.open(buildWhatsAppHref(q, links[q.id] ?? null), '_blank');
    if (popup) popup.opener = null;
    if (q.status === 'DRAFT') {
      setMarkSentPromptId(q.id);
    }
  };

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-5 rounded-2xl border border-admin-gray-200/80 bg-white p-4 shadow-sm sm:p-6 lg:p-8"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
        <div>
          <h2 id={headingId} className="font-headline text-headline-md text-admin-gray-900">
            Quotations
          </h2>
          <p className="font-body text-body-sm text-admin-gray-500">
            Share itemised trek quotes over WhatsApp or PDF. A quote does not hold seats.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditingQuotation(null);
            setEditorLead(null);
            setEditorOpen(true);
          }}
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-admin-green-700 px-4 font-label text-label-md text-white hover:bg-admin-green-800"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          New quotation
        </button>
      </div>

      <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-sm text-amber-950">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
        <span>A quote does not hold seats. Convert to a booking in the desk to reserve spots.</span>
      </div>

      <QuotationAnalyticsPanel getToken={getToken} />

      <div role="group" aria-label="Quotation status filters" className="flex flex-wrap gap-1.5">
        {STATUS_FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            aria-pressed={statusFilter === f.value}
            onClick={() => setStatusFilter(f.value)}
            className={`min-h-[44px] rounded-full border px-3.5 font-label text-xs font-semibold md:min-h-[34px] ${
              statusFilter === f.value
                ? 'border-admin-green-700 bg-admin-green-700 text-white'
                : 'border-admin-gray-200 bg-white text-admin-gray-900 hover:bg-admin-gray-100'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {statusMessage && (
        <p role="status" className="text-sm text-success">
          {statusMessage}
        </p>
      )}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-error/40 bg-error-container/40 px-4 py-2.5 text-sm text-error"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="min-h-[44px] rounded-lg bg-admin-green-700 px-3 font-label text-xs font-semibold text-white"
          >
            Retry
          </button>
        </div>
      )}

      {isLoading ? (
        <p aria-busy="true" className="text-sm text-admin-gray-500">
          Loading quotations…
        </p>
      ) : quotations.length === 0 ? (
        <p className="rounded-xl border border-dashed border-admin-gray-200 p-8 text-center text-sm text-admin-gray-500">
          No quotations match this filter yet.
        </p>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Quotations">
          {quotations.map((q) => {
            const busy = busyId === q.id;
            return (
              <li
                key={q.id}
                data-testid="quotation-row"
                className="flex flex-col gap-3 rounded-2xl border border-admin-gray-200/85 bg-white p-4 shadow-[0_2px_12px_rgba(11,31,23,0.04)]"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold tabular-nums text-admin-gray-900">
                        {q.reference}
                      </span>
                      <span className={statusBadgeClass(q.status)}>{q.status}</span>
                      {q.revision > 1 && (
                        <span className="font-mono text-[11px] font-semibold text-admin-gray-600">
                          Revision {q.revision}
                        </span>
                      )}
                      {q.expired && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-error/40 bg-error-container/70 px-2 py-0.5 font-mono text-[11px] font-semibold text-on-error-container">
                          <AlertCircle className="h-3 w-3" aria-hidden="true" />
                          Expired
                        </span>
                      )}
                    </div>
                    <p className="font-headline text-title-sm text-admin-gray-900">
                      {q.customerName}
                      {q.customerPhone ? (
                        <span className="ml-2 font-mono text-xs font-normal tabular-nums text-admin-gray-500">
                          {q.customerPhone}
                        </span>
                      ) : null}
                    </p>
                    <p className="text-sm text-admin-gray-700">
                      {q.tripTitle}
                      {q.batchCode ? ` · ${q.batchCode}` : ''}
                      {q.batchStartDate ? ` (${formatIsoDate(q.batchStartDate)})` : ''}
                    </p>
                    <p className="font-mono text-xs tabular-nums text-admin-gray-500">
                      {q.seatCount} seat{q.seatCount === 1 ? '' : 's'}
                      {q.complimentarySeats > 0 ? ` (${q.complimentarySeats} complimentary)` : ''} ·
                      Valid until {formatIsoDate(q.validUntil)}
                    </p>
                  </div>
                  <div className="shrink-0 sm:text-right">
                    <p className="font-mono text-lg font-bold tabular-nums text-admin-gray-900">
                      {formatInr(q.totalInr)}
                    </p>
                    {q.discountInr > 0 && (
                      <p className="font-mono text-[11px] tabular-nums text-admin-gray-500">
                        Discount {formatInr(q.discountInr)}
                      </p>
                    )}
                  </div>
                </div>

                {q.options.length > 0 && (
                  <ul className="flex flex-wrap gap-2" aria-label={`Packages in ${q.reference}`}>
                    {q.options.map((option) => (
                      <li
                        key={option.key}
                        className={`rounded-lg border px-2.5 py-1 text-xs tabular-nums ${
                          option.key === q.acceptedOptionKey
                            ? 'border-admin-green-700 bg-admin-green-50 font-semibold text-admin-green-900'
                            : 'border-admin-gray-200 text-admin-gray-700'
                        }`}
                      >
                        {option.name} {formatInr(option.totalInr)}
                        {option.key === q.acceptedOptionKey
                          ? ' · accepted'
                          : option.recommended
                            ? ' · recommended'
                            : ''}
                      </li>
                    ))}
                  </ul>
                )}

                <QuotationCustomerPanel
                  quotation={q}
                  link={links[q.id] ?? null}
                  busy={busy}
                  onCreateLink={() =>
                    void runFor(q, 'Unable to create the customer link.', (token) =>
                      createLink(token, q),
                    )
                  }
                  onRemoveLink={() => void handleRemoveLink(q)}
                  onSendLink={() => handleSendWhatsApp(q)}
                  onDownloadRevision={(revision) => void handleDownloadPdf(q, revision)}
                />

                {acceptPromptId === q.id && (
                  <div className="flex flex-col gap-2 rounded-xl border border-admin-green-700/30 bg-admin-green-50 p-3 sm:flex-row sm:items-end">
                    <label className="flex flex-1 flex-col gap-1 text-xs font-medium text-admin-green-900">
                      Package the customer accepted
                      <select
                        value={acceptOption}
                        onChange={(e) => setAcceptOption(e.target.value)}
                        className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                      >
                        <option value="">Choose a package</option>
                        {q.options.map((option) => (
                          <option key={option.key} value={option.key}>
                            {option.name} ({formatInr(option.totalInr)})
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      disabled={busy || !acceptOption}
                      onClick={() => void handleStatusTransition(q, 'ACCEPTED', acceptOption)}
                      className="min-h-[44px] rounded-lg bg-admin-green-700 px-3.5 font-label text-xs font-semibold text-white disabled:opacity-60"
                    >
                      Confirm accepted
                    </button>
                    <button
                      type="button"
                      onClick={() => setAcceptPromptId(null)}
                      className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 font-label text-xs font-semibold text-admin-gray-800"
                    >
                      Cancel
                    </button>
                  </div>
                )}

                {q.expired && q.status === 'DRAFT' && (
                  <p className="text-xs text-admin-gray-600">
                    Edit the valid-until date before sending this quote.
                  </p>
                )}

                {markSentPromptId === q.id && (
                  <div
                    role="region"
                    aria-label={`Confirm ${q.reference} sent`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-admin-green-700/30 bg-admin-green-50 p-3 text-sm text-admin-green-900"
                  >
                    <span>Mark {q.reference} as sent?</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleStatusTransition(q, 'SENT')}
                        className="min-h-[44px] rounded-lg bg-admin-green-700 px-3.5 font-label text-xs font-semibold text-white md:min-h-[36px]"
                      >
                        Yes, mark sent
                      </button>
                      <button
                        type="button"
                        onClick={() => setMarkSentPromptId(null)}
                        className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 font-label text-xs font-semibold text-admin-gray-800 md:min-h-[36px]"
                      >
                        Not yet
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 border-t border-admin-gray-100 pt-2.5">
                  {q.status === 'DRAFT' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setEditingQuotation(q);
                        setEditorLead(null);
                        setEditorOpen(true);
                      }}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-admin-gray-300 bg-white px-3 font-label text-xs font-semibold text-admin-gray-900 hover:bg-admin-gray-100 md:min-h-[36px]"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Edit
                    </button>
                  )}
                  {q.status === 'DRAFT' && !q.expired && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSendWithLink(q)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-admin-green-700 px-3 font-label text-xs font-semibold text-white hover:bg-admin-green-800 disabled:opacity-60 md:min-h-[36px]"
                    >
                      <Send className="h-3.5 w-3.5" aria-hidden="true" />
                      {busy ? 'Working…' : hasActiveLink(q) ? 'Send this revision' : 'Send with private link'}
                    </button>
                  )}
                  {(q.status === 'SENT' || q.status === 'DECLINED') && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRevise(q)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-admin-gray-300 bg-white px-3 font-label text-xs font-semibold text-admin-gray-900 hover:bg-admin-gray-100 md:min-h-[36px]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      Revise
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDownloadPdf(q)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-admin-gray-300 bg-white px-3 font-label text-xs font-semibold text-admin-gray-900 hover:bg-admin-gray-100 md:min-h-[36px]"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Download PDF
                  </button>
                  {(q.status === 'DRAFT' || q.status === 'SENT') && !q.expired && !links[q.id] && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleSendWhatsApp(q)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-success bg-white px-3 font-label text-xs font-semibold text-success hover:bg-success hover:text-on-success md:min-h-[36px]"
                    >
                      <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      Send on WhatsApp
                    </button>
                  )}
                  {q.status === 'SENT' && !q.expired && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (q.options.length > 0) {
                          setAcceptOption('');
                          setAcceptPromptId(q.id);
                        } else {
                          void handleStatusTransition(q, 'ACCEPTED');
                        }
                      }}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-admin-green-700 px-3 font-label text-xs font-semibold text-white hover:bg-admin-green-800 md:min-h-[36px]"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      Mark accepted
                    </button>
                  )}
                  {q.status === 'SENT' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleStatusTransition(q, 'DECLINED')}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-admin-gray-300 bg-white px-3 font-label text-xs font-semibold text-admin-gray-800 hover:border-error hover:text-error md:min-h-[36px]"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                      Mark declined
                    </button>
                  )}
                  {q.bookingId && q.bookingReference ? (
                    onOpenBooking ? (
                      <button
                        type="button"
                        onClick={() => onOpenBooking(q.bookingId!)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-admin-green-700 bg-admin-green-50 px-3 font-label text-xs font-semibold text-admin-green-800 hover:bg-admin-green-100 md:min-h-[36px]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        Booked as {q.bookingReference}
                      </button>
                    ) : (
                      <span className="inline-flex min-h-[44px] items-center rounded-lg border border-admin-green-200 bg-admin-green-50 px-3 font-mono text-xs font-semibold text-admin-green-800 md:min-h-[36px]">
                        Booked as {q.bookingReference}
                      </span>
                    )
                  ) : (
                    onOpenInDesk &&
                    q.status === 'ACCEPTED' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onOpenInDesk(q)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-admin-green-700 px-3 font-label text-xs font-semibold text-white hover:bg-admin-green-800 md:min-h-[36px]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        Book this quote
                      </button>
                    )
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {editorOpen && (
        <QuotationEditor
          trips={trips}
          batches={batches}
          getToken={getToken}
          initialLead={editorLead}
          initialQuotation={editingQuotation}
          onClose={() => {
            setEditorOpen(false);
            setEditingQuotation(null);
            setEditorLead(null);
          }}
          onSaved={(saved) => {
            setEditorOpen(false);
            setEditingQuotation(null);
            setEditorLead(null);
            setStatusMessage(`Saved quotation ${saved.reference}.`);
            void load();
          }}
        />
      )}
    </section>
  );
}
