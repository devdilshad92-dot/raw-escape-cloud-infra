import { Check, Copy } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { deleteAdminWaitlistEntry, fetchAdminWaitlist } from '../../services/adminCmsApi';
import {
  offerAdminWaitlistSeats,
  regenerateAdminWaitlistOfferLink,
  withdrawAdminWaitlistOffer,
} from '../../services/waitlistOffersApi';
import type { AdminWaitlistEntry, WaitlistOfferStatus } from '../../types/admin';
import { describeWaitlistStatus } from '../../utils/waitlistStatus';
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
} from './AdminFormPrimitives';

interface AdminWaitlistSectionProps {
  getToken: () => Promise<string | null>;
  /** Opens the WhatsApp Desk prefilled with this entry (ops roles only). */
  onConvertToBooking?: (entry: AdminWaitlistEntry) => void;
}

const dateFormatter = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

const dateTimeFormatter = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

const OFFER_CHIP_STYLE: Record<WaitlistOfferStatus, string> = {
  WAITING: 'border-slate-300 bg-slate-100 text-slate-700',
  OFFERED: 'border-amber-300 bg-amber-50 text-amber-800',
  ACCEPTED: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  DECLINED: 'border-slate-300 bg-slate-100 text-slate-600',
  EXPIRED: 'border-rose-200 bg-rose-50 text-rose-700',
};

interface BatchGroup {
  batchId: string;
  label: string;
  seatsLeft: number;
  entries: AdminWaitlistEntry[];
}

interface OneTimeOfferLink {
  entryId: string;
  name: string;
  offerUrl: string;
}

/** wa.me chat with the traveller about their waitlisted batch (opens WhatsApp; nothing is sent automatically). */
function waitlistWhatsAppHref(entry: AdminWaitlistEntry): string {
  const digits = entry.phone.replace(/\D+/g, '');
  const firstName = entry.name.split(' ')[0];
  const text = `Hi ${firstName}, about your waitlist spot for ${entry.tripTitle} (${entry.batchCode}): `;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/**
 * Sold-out batch waitlists grouped by departure, with seat offer controls (Operations).
 */
export function AdminWaitlistSection({ getToken, onConvertToBooking }: AdminWaitlistSectionProps) {
  const headingId = useId();
  const [entries, setEntries] = useState<AdminWaitlistEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  // Kept strictly in component memory so the raw offer link is shown once and never persisted.
  const [oneTimeLink, setOneTimeLink] = useState<OneTimeOfferLink | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const load = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      setEntries(await fetchAdminWaitlist(token));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load the waitlist.');
    } finally {
      setIsLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    void load();
  }, [load]);

  const groups = useMemo<BatchGroup[]>(() => {
    const byBatch = new Map<string, BatchGroup>();
    for (const entry of entries) {
      const group = byBatch.get(entry.batchId) ?? {
        batchId: entry.batchId,
        label: `${entry.tripTitle} · ${entry.batchCode} · ${dateFormatter.format(new Date(`${entry.startDate}T00:00:00`))}`,
        seatsLeft: entry.seatsLeft,
        entries: [],
      };
      group.entries.push(entry);
      byBatch.set(entry.batchId, group);
    }
    return [...byBatch.values()];
  }, [entries]);

  const replaceEntry = (updated: AdminWaitlistEntry) => {
    setEntries((prev) =>
      prev.map((item) => {
        if (item.id === updated.id) return updated;
        if (item.batchId === updated.batchId) return { ...item, seatsLeft: updated.seatsLeft };
        return item;
      }),
    );
  };

  const handleOfferSeats = async (entry: AdminWaitlistEntry) => {
    setError(null);
    setStatusMessage(null);
    setCopiedLink(false);
    setBusyId(entry.id);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const res = await offerAdminWaitlistSeats(token, entry.id);
      replaceEntry(res.entry);
      setOneTimeLink({ entryId: entry.id, name: entry.name, offerUrl: res.offerUrl });
      setStatusMessage(`Held ${entry.seatsRequested} seat(s) for ${entry.name}. Copy the link below.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to offer seats.');
    } finally {
      setBusyId(null);
    }
  };

  const handleWithdrawOffer = async (entry: AdminWaitlistEntry) => {
    setError(null);
    setStatusMessage(null);
    setBusyId(entry.id);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const updated = await withdrawAdminWaitlistOffer(token, entry.id);
      replaceEntry(updated);
      if (oneTimeLink?.entryId === entry.id) setOneTimeLink(null);
      setStatusMessage(`Withdrew ${entry.name}'s offer and released ${entry.seatsRequested} seat(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to withdraw offer.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRegenerateLink = async (entry: AdminWaitlistEntry) => {
    setError(null);
    setStatusMessage(null);
    setCopiedLink(false);
    setBusyId(entry.id);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const res = await regenerateAdminWaitlistOfferLink(token, entry.id);
      replaceEntry(res.entry);
      setOneTimeLink({ entryId: entry.id, name: entry.name, offerUrl: res.offerUrl });
      setStatusMessage(`Generated a new offer link for ${entry.name}. Previous links no longer work.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate a new offer link.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyOneTimeLink = async () => {
    if (!oneTimeLink) return;
    try {
      await navigator.clipboard.writeText(oneTimeLink.offerUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setError('Could not copy automatically. Select the link box and copy manually.');
    }
  };

  const handleRemove = async (entry: AdminWaitlistEntry) => {
    setError(null);
    setStatusMessage(null);
    setBusyId(entry.id);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      await deleteAdminWaitlistEntry(token, entry.id);
      setEntries((prev) => prev.filter((e) => e.id !== entry.id));
      if (oneTimeLink?.entryId === entry.id) setOneTimeLink(null);
      setStatusMessage(`Removed ${entry.name} from the ${entry.batchCode} waitlist.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove the waitlist entry.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-gutter-lg">
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <h2 id={headingId} className="font-headline text-headline-sm text-admin-gray-900">
            Waitlist
          </h2>
          <p className="font-body text-body-md text-admin-gray-500">
            Travellers waiting on sold-out batches. When seats reopen they receive a timed offer
            link holding their seats; anyone not reached on WhatsApp needs the link sent manually.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="min-h-[40px] px-gutter-md rounded-md border border-admin-gray-200 font-label text-label-md"
        >
          Refresh
        </button>
      </div>

      <div aria-live="polite" className="space-y-2">
        {statusMessage && (
          <p className="px-gutter-md py-gutter-sm rounded-md bg-admin-green-100 text-admin-green-900 font-body text-body-sm">
            {statusMessage}
          </p>
        )}
        {error && (
          <p
            role="alert"
            className="px-gutter-md py-gutter-sm rounded-md bg-error-container text-on-error-container font-body text-body-sm"
          >
            {error}
          </p>
        )}
      </div>

      {oneTimeLink && (
        <div
          role="region"
          aria-label="Waitlist offer link"
          className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4"
        >
          <div className="space-y-0.5">
            <p className="text-sm font-semibold text-amber-900">
              Offer link for {oneTimeLink.name} — copy it now
            </p>
            <p className="text-xs text-amber-800">
              For privacy, this link is shown only once and is never saved in your browser.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              readOnly
              aria-label="Generated offer link"
              value={oneTimeLink.offerUrl}
              className="min-h-[44px] min-w-[220px] flex-1 rounded-lg border border-amber-300 bg-white px-3 font-mono text-xs text-admin-gray-900"
            />
            <button
              type="button"
              onClick={() => void handleCopyOneTimeLink()}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-amber-400 bg-white px-4 text-xs font-semibold text-amber-900 hover:bg-amber-100"
            >
              {copiedLink ? (
                <Check className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Copy className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{copiedLink ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={() => setOneTimeLink(null)}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-admin-gray-300 bg-white px-3 text-xs font-medium text-admin-gray-700"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {isLoading ? (
        <p className="font-body text-body-md text-admin-gray-500">Loading waitlist…</p>
      ) : loadError ? (
        <p role="alert" className="font-body text-body-md text-error">
          {loadError}
        </p>
      ) : groups.length === 0 ? (
        <p className="font-body text-body-md text-admin-gray-500">
          Nobody is on a waitlist right now.
        </p>
      ) : (
        groups.map((group) => (
          <div
            key={group.batchId}
            className={`${RT_WRAP} mb-6 md:mb-0`}
          >
            <div className="mb-3 md:mb-0 flex flex-wrap items-center justify-between gap-gutter-sm px-4 md:px-5 py-3.5 rounded-2xl md:rounded-none border md:border-0 md:border-b border-admin-gray-200 bg-admin-gray-100/80 md:bg-admin-gray-50">
              <h3 className="font-headline text-title-sm text-admin-gray-900">{group.label}</h3>
              <span className="font-mono text-mono-sm text-admin-gray-600 tabular-nums">
                {group.entries.length} waiting ·{' '}
                {group.entries.reduce((sum, e) => sum + e.seatsRequested, 0)} seats wanted ·{' '}
                {group.seatsLeft} free now
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className={RT_TABLE}>
                <thead className={RT_THEAD}>
                  <tr className={ADMIN_TABLE_THEAD_ROW}>
                    <th className={ADMIN_TABLE_TH}>Traveller</th>
                    <th className={ADMIN_TABLE_TH}>Seats</th>
                    <th className={ADMIN_TABLE_TH}>Joined</th>
                    <th className={ADMIN_TABLE_TH}>Offer</th>
                    <th className={ADMIN_TABLE_TH}>Status</th>
                    <th className={`${ADMIN_TABLE_TH} text-right`}>Actions</th>
                  </tr>
                </thead>
                <tbody className={`${RT_TBODY} font-body text-body-sm`}>
                  {group.entries.map((entry) => {
                    const offerStatus: WaitlistOfferStatus = entry.offerStatus ?? 'WAITING';
                    const statusText = describeWaitlistStatus(entry);
                    const isBusy = busyId === entry.id;
                    return (
                    <tr key={entry.id} className={RT_TR}>
                      <td className={RT_TD_TITLE}>
                        <div className="font-medium text-admin-gray-900">{entry.name}</div>
                        <div className="font-mono text-mono-sm text-admin-gray-500">
                          {entry.email} • {entry.phone}
                        </div>
                      </td>
                      <td data-label="Seats" className={`${RT_TD} font-mono tabular-nums`}>
                        {entry.seatsRequested}
                      </td>
                      <td data-label="Joined" className={`${RT_TD} text-admin-gray-600`}>
                        {dateFormatter.format(new Date(entry.createdAt))}
                      </td>
                      <td data-label="Offer" className={RT_TD}>
                        <div className="flex flex-col items-start gap-1">
                          <span
                            className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${OFFER_CHIP_STYLE[offerStatus]}`}
                          >
                            {offerStatus}
                          </span>
                          {offerStatus === 'OFFERED' && entry.offerExpiresAt && (
                            <span className="text-[11px] text-admin-gray-500 tabular-nums">
                              Expires {dateTimeFormatter.format(new Date(entry.offerExpiresAt))}
                            </span>
                          )}
                          {entry.offerBookingReference && (
                            <span className="font-mono text-[11px] text-emerald-800">
                              {entry.offerBookingReference}
                            </span>
                          )}
                        </div>
                      </td>
                      <td data-label="Status" className={RT_TD}>
                        <span className={statusBadgeClass(statusText)}>{statusText}</span>
                      </td>
                      <td className={RT_TD_ACTIONS}>
                        {offerStatus === 'WAITING' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleOfferSeats(entry)}
                            aria-label={`Offer seats to ${entry.name}`}
                            className={`${ADMIN_TABLE_ACTION_BTN} mr-2`}
                          >
                            Offer seats
                          </button>
                        )}
                        {offerStatus === 'OFFERED' && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleRegenerateLink(entry)}
                              aria-label={`Generate new offer link for ${entry.name}`}
                              className={`${ADMIN_TABLE_ACTION_BTN} mr-2`}
                            >
                              New link
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleWithdrawOffer(entry)}
                              aria-label={`Withdraw offer for ${entry.name}`}
                              className={`${ADMIN_TABLE_ACTION_BTN} mr-2`}
                            >
                              Withdraw offer
                            </button>
                          </>
                        )}
                        {/* An offer already holds these seats (or became a booking); the desk must not book them again. */}
                        {onConvertToBooking && offerStatus === 'WAITING' && (
                          <button
                            type="button"
                            onClick={() => onConvertToBooking(entry)}
                            aria-label={`Convert ${entry.name} to booking`}
                            className={`${ADMIN_TABLE_ACTION_BTN} mr-2`}
                          >
                            Convert to Booking
                          </button>
                        )}
                        <a
                          href={waitlistWhatsAppHref(entry)}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Notify ${entry.name} on WhatsApp`}
                          className={`${ADMIN_TABLE_ACTION_BTN} mr-2 inline-flex items-center`}
                        >
                          Notify WhatsApp
                        </a>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleRemove(entry)}
                          aria-label={`Remove ${entry.name} from waitlist`}
                          className={ADMIN_TABLE_ACTION_BTN}
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}
    </section>
  );
}
