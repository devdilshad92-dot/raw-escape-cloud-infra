import { ExternalLink, GitMerge, Plus, Tag, X } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../../hooks/useFocusTrap';
import {
  fetchCustomerDetail,
  fetchCustomerMergeCandidates,
  updateCustomer,
} from '../../../services/customersApi';
import { adjustCustomerLoyalty } from '../../../services/loyaltyMessagingApi';
import type {
  CustomerDetailResponse,
  CustomerMergeCandidate,
  CustomerMergeResponse,
  CustomerMessageItem,
} from '../../../types/customers';
import { formatDateTimeIst, formatIsoDate } from '../../../utils/batchLifecycle';
import { statusBadgeClass } from '../AdminFormPrimitives';
import { CustomerMergeDialog } from './CustomerMergeDialog';

interface CustomerProfileDrawerProps {
  customerId: string;
  getToken: () => Promise<string | null>;
  canManageLoyalty?: boolean;
  onClose: () => void;
  onOpenBooking?: (bookingId: string) => void;
  onCustomerChanged?: () => void;
}

const MAX_TAGS = 10;
const MAX_TAG_LENGTH = 24;

function formatPaiseInr(paise: number): string {
  const rupees = paise / 100;
  const hasDecimals = Math.abs(paise % 100) !== 0;
  return `₹${rupees.toLocaleString('en-IN', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

const LOYALTY_KIND_LABELS: Record<string, string> = {
  EARN: 'Earned',
  REDEEM: 'Used',
  REVERSAL: 'Reversed',
  ADJUST: 'Adjusted',
  EXPIRE: 'Expired',
};

/** "Opened" means staff opened WhatsApp with the text; WhatsApp does not tell us if it was sent. */
const MESSAGE_STATUS_LABELS: Record<string, string> = {
  OPENED: 'WhatsApp opened',
  PENDING: 'Sending…',
  SENT: 'Sent',
  SKIPPED: 'Not sent',
  FAILED: 'Failed',
};

// Only Meta's signed status updates set these; a send alone never claims delivery.
const DELIVERY_LABELS: Record<string, string> = {
  DELIVERED: 'Delivered',
  READ: 'Read',
  FAILED: 'Not delivered',
};

const PURPOSE_LABELS: Record<string, string> = {
  ABANDONED_CHECKOUT: 'Checkout follow-up',
  REVIEW_REQUEST: 'Review request',
  INACTIVE_CUSTOMER: 'Trip reminder',
  QUOTE_EXPIRING: 'Quotation reminder',
  BALANCE_REMINDER: 'Payment reminder',
  ROSTER_REMINDER: 'Traveller details reminder',
  DEPARTURE_UPDATE: 'Departure update',
};

function messageStatusLabel(message: CustomerMessageItem): string {
  if (message.deliveryStatus && DELIVERY_LABELS[message.deliveryStatus]) {
    return DELIVERY_LABELS[message.deliveryStatus];
  }
  return MESSAGE_STATUS_LABELS[message.status] ?? message.status;
}

function formatInr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

/**
 * Full-screen on phones, slide-over drawer on desktop for a single customer profile.
 * Opens from `?tab=customers&customer=<uuid>`.
 */
export function CustomerProfileDrawer({
  customerId,
  getToken,
  canManageLoyalty = false,
  onClose,
  onOpenBooking,
  onCustomerChanged,
}: CustomerProfileDrawerProps) {
  const titleId = useId();
  const drawerRef = useRef<HTMLDivElement>(null);
  useFocusTrap(true, drawerRef, onClose);

  const [detail, setDetail] = useState<CustomerDetailResponse | null>(null);
  const [candidates, setCandidates] = useState<CustomerMergeCandidate[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Editable form state
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const [tagError, setTagError] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [marketingConsent, setMarketingConsent] = useState(false);

  const [mergeTarget, setMergeTarget] = useState<CustomerMergeCandidate | null>(null);
  const [mergeNotice, setMergeNotice] = useState<string | null>(null);

  const [adjustMode, setAdjustMode] = useState<'add' | 'deduct'>('add');
  const [adjustPoints, setAdjustPoints] = useState('');
  const [adjustNote, setAdjustNote] = useState('');
  const [isAdjusting, setIsAdjusting] = useState(false);
  const [adjustError, setAdjustError] = useState<string | null>(null);

  const handleAdjustLoyalty = async () => {
    if (!detail || isAdjusting) return;
    setAdjustError(null);
    const amount = Number.parseInt(adjustPoints, 10);
    if (!Number.isFinite(amount) || amount <= 0) {
      setAdjustError('Enter the number of points.');
      return;
    }
    if (!adjustNote.trim()) {
      setAdjustError('A short note is required for manual point adjustments.');
      return;
    }
    setIsAdjusting(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      await adjustCustomerLoyalty(token, detail.id, { points: adjustMode === 'add' ? amount : -amount, note: adjustNote.trim() });
      setAdjustPoints('');
      setAdjustNote('');
      // Refresh the ledger only: unsaved edits in the profile form stay as typed.
      setDetail(await fetchCustomerDetail(token, detail.id));
      onCustomerChanged?.();
    } catch (err) {
      setAdjustError(err instanceof Error ? err.message : 'Unable to adjust loyalty points.');
    } finally {
      setIsAdjusting(false);
    }
  };

  const hydrate = (next: CustomerDetailResponse) => {
    setDetail(next);
    setFullName(next.fullName);
    setEmail(next.email ?? '');
    setTags(next.tags);
    setNotes(next.notes ?? '');
    setMarketingConsent(next.marketingConsent);
  };

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired. Please sign in again.');
        const [profile, dupes] = await Promise.all([
          fetchCustomerDetail(token, customerId, signal),
          fetchCustomerMergeCandidates(token, customerId, signal),
        ]);
        if (signal?.aborted) return;
        hydrate(profile);
        setCandidates(dupes);
      } catch (err) {
        if (signal?.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Unable to load customer profile.');
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [customerId, getToken],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const addTag = () => {
    const cleaned = tagDraft.trim();
    if (!cleaned) return;
    if (cleaned.length > MAX_TAG_LENGTH) {
      setTagError(`Tags must be ${MAX_TAG_LENGTH} characters or fewer.`);
      return;
    }
    if (tags.length >= MAX_TAGS) {
      setTagError(`At most ${MAX_TAGS} tags allowed.`);
      return;
    }
    if (tags.some((t) => t.toLowerCase() === cleaned.toLowerCase())) {
      setTagError('Tag already added.');
      return;
    }
    setTags((prev) => [...prev, cleaned]);
    setTagDraft('');
    setTagError(null);
  };

  const removeTag = (tag: string) => {
    setTags((prev) => prev.filter((t) => t !== tag));
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail || isSaving) return;
    const trimmedName = fullName.trim();
    if (!trimmedName) {
      setError('Full name is required.');
      return;
    }
    setIsSaving(true);
    setError(null);
    setSaveMessage(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const updated = await updateCustomer(token, detail.id, {
        fullName: trimmedName,
        email: email.trim() || null,
        tags,
        notes: notes.trim() || null,
        marketingConsent,
      });
      hydrate(updated);
      setSaveMessage('Profile saved.');
      onCustomerChanged?.();
      // Refresh duplicates in case email or name changed.
      fetchCustomerMergeCandidates(token, detail.id)
        .then((dupes) => setCandidates(dupes))
        .catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save customer profile.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleMerged = (result: CustomerMergeResponse) => {
    setMergeTarget(null);
    setMergeNotice(
      `Merged duplicate profile. Moved ${result.bookingsMoved} booking(s), ${result.leadsMoved} lead(s), and ${result.quotationsMoved} quotation(s).`,
    );
    onCustomerChanged?.();
    void load();
  };

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-50 flex justify-end bg-admin-gray-900/40 backdrop-blur-sm"
      role="presentation"
      onClick={onClose}
    >
      <div
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex h-[100dvh] w-full flex-col bg-white shadow-2xl sm:max-w-xl sm:border-l sm:border-admin-gray-200"
      >
        <header className="flex items-start justify-between gap-3 border-b border-admin-gray-200 px-4 py-3.5 sm:px-6">
          <div className="min-w-0">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gold-800">
              Customer profile
            </p>
            <h2 id={titleId} className="truncate font-headline text-title-lg text-admin-gray-900">
              {detail ? detail.fullName : 'Customer'}
            </h2>
            {detail && (
              <p className="font-mono text-xs tabular-nums text-admin-gray-500">{detail.phone}</p>
            )}
          </div>
          <button
            type="button"
            aria-label="Close customer profile"
            onClick={onClose}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>

        {isLoading ? (
          <div aria-busy="true" className="flex-1 p-6 text-sm text-admin-gray-500">
            Loading customer profile…
          </div>
        ) : error && !detail ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <p role="alert" className="text-sm text-error">
              {error}
            </p>
            <button
              type="button"
              onClick={() => void load()}
              className="min-h-[44px] rounded-lg bg-admin-green-700 px-4 font-label text-label-md text-white"
            >
              Retry
            </button>
          </div>
        ) : detail ? (
          <form onSubmit={(e) => void handleSave(e)} className="flex min-h-0 flex-1 flex-col">
            <div className="flex-1 space-y-6 overflow-y-auto px-4 py-4 sm:px-6">
              {mergeNotice && (
                <p
                  role="status"
                  className="rounded-xl border border-admin-green-700/30 bg-admin-green-50 px-3 py-2 text-sm text-admin-green-800"
                >
                  {mergeNotice}
                </p>
              )}
              {/* Stats */}
              <section aria-label="Customer stats" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <div className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-admin-gray-500">
                    Net received
                  </p>
                  <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-admin-gray-900">
                    {formatPaiseInr(detail.lifetimeNetPaise)}
                  </p>
                </div>
                <div className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-admin-gray-500">
                    Captured
                  </p>
                  <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-admin-gray-900">
                    {formatPaiseInr(detail.lifetimeCapturedPaise)}
                  </p>
                </div>
                <div className="col-span-2 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3 sm:col-span-1">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-admin-gray-500">
                    Refunded
                  </p>
                  <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-admin-gray-900">
                    {formatPaiseInr(detail.lifetimeRefundedPaise)}
                  </p>
                </div>
              </section>

              {/* Contact & details */}
              <section aria-labelledby="customer-contact-heading" className="space-y-3">
                <h3
                  id="customer-contact-heading"
                  className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gray-500"
                >
                  Contact &amp; preferences
                </h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-admin-gray-700">Full name</span>
                    <input
                      type="text"
                      required
                      maxLength={150}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-admin-gray-700">Email</span>
                    <input
                      type="email"
                      maxLength={254}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@example.com"
                      className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                    />
                  </label>
                </div>

                {/* Tags editor */}
                <div className="space-y-2">
                  <span className="block text-xs font-medium text-admin-gray-700">
                    Tags ({tags.length}/{MAX_TAGS})
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {tags.length === 0 ? (
                      <span className="text-xs text-admin-gray-500">No tags yet.</span>
                    ) : (
                      tags.map((tag) => (
                        <span
                          key={tag}
                          className="inline-flex items-center gap-1 rounded-full border border-admin-gray-200 bg-admin-gray-50 pl-2.5 pr-1 text-xs font-medium text-admin-gray-800"
                        >
                          <Tag className="h-3 w-3 text-admin-gray-500" aria-hidden="true" />
                          {tag}
                          <button
                            type="button"
                            aria-label={`Remove tag ${tag}`}
                            onClick={() => removeTag(tag)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-full hover:bg-admin-gray-200"
                          >
                            <X className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </span>
                      ))
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      aria-label="Add customer tag"
                      placeholder="Add tag (e.g. Repeat, VIP)"
                      maxLength={MAX_TAG_LENGTH}
                      value={tagDraft}
                      onChange={(e) => {
                        setTagDraft(e.target.value);
                        setTagError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addTag();
                        }
                      }}
                      className="min-h-[44px] flex-1 rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                    />
                    <button
                      type="button"
                      onClick={addTag}
                      className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg border border-admin-gray-300 bg-white px-3 font-label text-label-md text-admin-gray-900 hover:bg-admin-gray-100"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      Add
                    </button>
                  </div>
                  {tagError && (
                    <p role="alert" className="text-xs text-error">
                      {tagError}
                    </p>
                  )}
                </div>

                {/* Notes */}
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-admin-gray-700">Internal notes</span>
                  <textarea
                    rows={3}
                    maxLength={2000}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Preferences, trip context, follow-up reminders"
                    className="rounded-lg border border-admin-gray-300 bg-white px-3 py-2 text-base text-admin-gray-900"
                  />
                </label>

                {/* Marketing consent */}
                <div className="rounded-xl border border-admin-gray-200 bg-admin-gray-50/70 p-3.5">
                  <label className="studio-raw flex cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      className="mt-1 h-5 w-5 shrink-0 accent-admin-green-700"
                      checked={marketingConsent}
                      onChange={(e) => setMarketingConsent(e.target.checked)}
                    />
                    <span className="space-y-1">
                      <span className="block text-sm font-medium text-admin-gray-900">
                        Marketing consent
                      </span>
                      <span className="block text-xs text-admin-gray-600">
                        Allows promotional updates and new trek announcements. Booking confirmations
                        and trek updates are sent separately regardless of this setting.
                      </span>
                      {detail.marketingConsentAt && (
                        <span className="block font-mono text-[11px] text-admin-gray-500">
                          Last updated: {formatDateTimeIst(detail.marketingConsentAt)}
                          {detail.marketingConsentSource
                            ? ` (${detail.marketingConsentSource})`
                            : ''}
                        </span>
                      )}
                    </span>
                  </label>
                </div>
              </section>

              {(detail.loyaltyEnabled || (detail.loyaltyEntries ?? []).length > 0) && (
              <section aria-labelledby="customer-loyalty-heading" className="space-y-3 rounded-xl border border-admin-gray-200 bg-admin-gray-50/50 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3
                    id="customer-loyalty-heading"
                    className="font-admin-sans text-sm font-semibold text-admin-gray-900"
                  >
                    Loyalty points
                  </h3>
                  <div className="flex items-center gap-2">
                    {detail.loyaltyTier && (
                      <span className="rounded-full bg-admin-gold-50 px-2.5 py-0.5 text-xs font-semibold text-admin-gold-900">
                        {detail.loyaltyTier}
                      </span>
                    )}
                    <span className="font-mono text-sm font-semibold text-admin-green-800 tabular-nums">
                      {(detail.loyaltyBalance ?? 0).toLocaleString('en-IN')} pts
                    </span>
                  </div>
                </div>
                {!detail.loyaltyEnabled && (
                  <p className="text-xs text-admin-gray-500">
                    The loyalty programme is currently turned off.
                  </p>
                )}
                {(detail.loyaltyEntries ?? []).length > 0 ? (
                  <ul className="divide-y divide-admin-gray-200 rounded-lg border border-admin-gray-200 bg-white">
                    {(detail.loyaltyEntries ?? []).slice(0, 10).map((entry) => (
                      <li key={entry.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                        <div className="min-w-0">
                          <span className="font-semibold text-admin-gray-800">{LOYALTY_KIND_LABELS[entry.kind] ?? entry.kind}</span>
                          {entry.note && (
                            <span className="ml-1.5 text-admin-gray-600">{entry.note}</span>
                          )}
                          <p className="text-[11px] text-admin-gray-500">
                            {formatDateTimeIst(entry.createdAt)}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 font-mono font-semibold tabular-nums ${
                            entry.points >= 0 ? 'text-admin-green-700' : 'text-error'
                          }`}
                        >
                          {entry.points >= 0 ? '+' : ''}
                          {entry.points.toLocaleString('en-IN')}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-admin-gray-500">No loyalty activity yet.</p>
                )}
                {canManageLoyalty && (
                  <div className="flex flex-col gap-2 border-t border-admin-gray-200 pt-2.5">
                    <span className="text-xs font-semibold text-admin-gray-700">
                      Adjust points
                    </span>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="flex gap-2">
                        {(['add', 'deduct'] as const).map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            aria-pressed={adjustMode === mode}
                            onClick={() => setAdjustMode(mode)}
                            className={`min-h-[44px] flex-1 rounded-lg border px-3 text-sm font-semibold ${
                              adjustMode === mode
                                ? 'border-admin-green-700 bg-admin-green-50 text-admin-green-800'
                                : 'border-admin-gray-300 bg-white text-admin-gray-700'
                            }`}
                          >
                            {mode === 'add' ? 'Add' : 'Deduct'}
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={7}
                        aria-label="Points"
                        placeholder="Points"
                        value={adjustPoints}
                        onChange={(e) => setAdjustPoints(e.target.value.replace(/[^\d]/g, ''))}
                        className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-2.5 text-base text-admin-gray-900"
                      />
                      <input
                        type="text"
                        maxLength={200}
                        aria-label="Adjustment note"
                        placeholder="Reason (required)"
                        value={adjustNote}
                        onChange={(e) => setAdjustNote(e.target.value)}
                        className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-2.5 text-base text-admin-gray-900"
                      />
                      <button
                        type="button"
                        disabled={isAdjusting}
                        onClick={() => void handleAdjustLoyalty()}
                        className="min-h-[44px] rounded-lg bg-admin-green-700 px-3 text-sm font-semibold text-white disabled:opacity-60"
                      >
                        {isAdjusting ? 'Saving…' : 'Save points'}
                      </button>
                    </div>
                    {adjustError && (
                      <p role="alert" className="text-xs font-medium text-error">
                        {adjustError}
                      </p>
                    )}
                  </div>
                )}
              </section>
              )}

              {(detail.messages ?? []).length > 0 && (
                <section aria-labelledby="customer-messages-heading" className="space-y-2.5">
                  <h3
                    id="customer-messages-heading"
                    className="font-admin-sans text-sm font-semibold text-admin-gray-900"
                  >
                    Recent messages
                  </h3>
                  <ul className="divide-y divide-admin-gray-200 rounded-lg border border-admin-gray-200 bg-white">
                    {(detail.messages ?? []).map((message) => (
                      <li key={message.id} className="flex items-start justify-between gap-2 px-3 py-2 text-xs">
                        <div className="min-w-0">
                          <p className="break-words font-semibold text-admin-gray-800">
                            {message.campaignName ??
                              message.templateName ??
                              (message.purpose ? PURPOSE_LABELS[message.purpose] : undefined) ??
                              (message.channel === 'WHATSAPP_API' ? 'Automatic message' : 'WhatsApp message')}
                          </p>
                          <p className="text-[11px] text-admin-gray-500">
                            {formatDateTimeIst(message.createdAt)}
                            {message.sentBy ? ` · ${message.sentBy}` : ''}
                          </p>
                        </div>
                        <span className="shrink-0 text-admin-gray-600">
                          {messageStatusLabel(message)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* Bookings */}
              <section aria-labelledby="customer-bookings-heading" className="space-y-2.5">
                <h3
                  id="customer-bookings-heading"
                  className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gray-500"
                >
                  Bookings ({detail.bookings.length})
                </h3>
                {detail.bookings.length === 0 ? (
                  <p className="text-sm text-admin-gray-500">No bookings yet.</p>
                ) : (
                  <ul className="space-y-2">
                    {detail.bookings.map((bk) => (
                      <li
                        key={bk.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-admin-gray-200 bg-white p-3"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-semibold tabular-nums text-admin-gray-900">
                              {bk.publicReference}
                            </span>
                            <span className={statusBadgeClass(bk.status)}>{bk.status}</span>
                          </div>
                          <p className="truncate text-sm font-medium text-admin-gray-900">
                            {bk.tripTitle}
                          </p>
                          <p className="font-mono text-xs tabular-nums text-admin-gray-500">
                            {bk.batchCode} · {formatIsoDate(bk.startDate)} · {bk.seatCount} seat
                            {bk.seatCount === 1 ? '' : 's'} · {formatInr(bk.totalAmountInr)}
                            {bk.balanceDueInr > 0
                              ? ` · Due ${formatInr(bk.balanceDueInr)}`
                              : ''}
                          </p>
                        </div>
                        {onOpenBooking && (
                          <button
                            type="button"
                            onClick={() => onOpenBooking(bk.id)}
                            className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-admin-gray-300 bg-white px-3 font-label text-xs font-semibold text-admin-gray-900 hover:border-admin-green-700 hover:text-admin-green-800"
                          >
                            Open
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Leads */}
              <section aria-labelledby="customer-leads-heading" className="space-y-2.5">
                <h3
                  id="customer-leads-heading"
                  className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gray-500"
                >
                  Leads ({detail.leads.length})
                </h3>
                {detail.leads.length === 0 ? (
                  <p className="text-sm text-admin-gray-500">No linked leads.</p>
                ) : (
                  <ul className="space-y-2">
                    {detail.leads.map((lead) => (
                      <li
                        key={lead.id}
                        className="rounded-xl border border-admin-gray-200 bg-white p-3 text-sm"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-admin-gray-900">
                            {lead.interestedTripSlug ?? 'General enquiry'}
                          </span>
                          <span className={statusBadgeClass(lead.status)}>{lead.status}</span>
                        </div>
                        <p className="mt-0.5 font-mono text-xs text-admin-gray-500">
                          {lead.leadScore} · {lead.sourceChannel}
                          {lead.followUpOn ? ` · Follow up ${formatIsoDate(lead.followUpOn)}` : ''}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Quotations */}
              <section aria-labelledby="customer-quotes-heading" className="space-y-2.5">
                <h3
                  id="customer-quotes-heading"
                  className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gray-500"
                >
                  Quotations ({detail.quotations.length})
                </h3>
                {detail.quotations.length === 0 ? (
                  <p className="text-sm text-admin-gray-500">No quotations yet.</p>
                ) : (
                  <ul className="space-y-2">
                    {detail.quotations.map((q) => (
                      <li
                        key={q.id}
                        className="rounded-xl border border-admin-gray-200 bg-white p-3 text-sm"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold tabular-nums text-admin-gray-900">
                            {q.reference}
                          </span>
                          <span className={statusBadgeClass(q.status)}>{q.status}</span>
                        </div>
                        <p className="font-medium text-admin-gray-900">{q.tripTitle}</p>
                        <p className="font-mono text-xs tabular-nums text-admin-gray-500">
                          {q.seatCount} seat{q.seatCount === 1 ? '' : 's'} · {formatInr(q.totalInr)}{' '}
                          · Valid until {formatIsoDate(q.validUntil)}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Possible duplicates */}
              <section aria-labelledby="customer-dupes-heading" className="space-y-2.5">
                <h3
                  id="customer-dupes-heading"
                  className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gray-500"
                >
                  Possible duplicates ({candidates.length})
                </h3>
                {candidates.length === 0 ? (
                  <p className="text-sm text-admin-gray-500">
                    No duplicate profiles detected by email or name.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {candidates.map((cand) => (
                      <li
                        key={cand.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/60 p-3"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-admin-gray-900">
                            {cand.fullName}
                          </p>
                          <p className="font-mono text-xs tabular-nums text-admin-gray-600">
                            {cand.phone}
                            {cand.email ? ` · ${cand.email}` : ''}
                          </p>
                          <p className="text-xs text-amber-900">{cand.matchReason}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setMergeTarget(cand)}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-amber-400 bg-white px-3 font-label text-xs font-semibold text-amber-950 hover:bg-amber-100"
                        >
                          <GitMerge className="h-3.5 w-3.5" aria-hidden="true" />
                          Review &amp; merge
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            {saveMessage && (
              <p
                role="status"
                className="border-t border-admin-green-700/30 bg-admin-green-50 px-4 py-2 text-sm text-admin-green-800 sm:px-6"
              >
                {saveMessage}
              </p>
            )}
            {error && (
              <p
                role="alert"
                className="border-t border-error/40 bg-error-container/40 px-4 py-2 text-sm text-error sm:px-6"
              >
                {error}
              </p>
            )}
            <footer className="sticky bottom-0 flex items-center justify-end gap-2 border-t border-admin-gray-200 bg-white px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-4 font-label text-label-md text-admin-gray-900 hover:bg-admin-gray-100"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="min-h-[44px] rounded-lg bg-admin-green-700 px-5 font-label text-label-md text-white hover:bg-admin-green-800 disabled:opacity-60"
              >
                {isSaving ? 'Saving…' : 'Save profile'}
              </button>
            </footer>
          </form>
        ) : null}
      </div>

      {detail && mergeTarget && (
        <CustomerMergeDialog
          survivor={detail}
          duplicate={mergeTarget}
          getToken={getToken}
          onClose={() => setMergeTarget(null)}
          onMerged={handleMerged}
        />
      )}
    </div>,
    document.body,
  );
}
