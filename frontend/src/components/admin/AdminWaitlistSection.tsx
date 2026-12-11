import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { deleteAdminWaitlistEntry, fetchAdminWaitlist } from '../../services/adminCmsApi';
import type { AdminWaitlistEntry } from '../../types/admin';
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

interface BatchGroup {
  batchId: string;
  label: string;
  seatsLeft: number;
  entries: AdminWaitlistEntry[];
}

/**
 * Sold-out batch waitlists grouped by departure, with notification outcomes (Operations).
 */
/** wa.me chat with the traveller about their waitlisted batch (opens WhatsApp; nothing is sent automatically). */
function waitlistWhatsAppHref(entry: AdminWaitlistEntry): string {
  const digits = entry.phone.replace(/\D+/g, '');
  const firstName = entry.name.split(' ')[0];
  const text = `Hi ${firstName}, about your waitlist spot for ${entry.tripTitle} (${entry.batchCode}): `;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export function AdminWaitlistSection({ getToken, onConvertToBooking }: AdminWaitlistSectionProps) {
  const headingId = useId();
  const [entries, setEntries] = useState<AdminWaitlistEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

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

  const handleRemove = async (entry: AdminWaitlistEntry) => {
    setError(null);
    setStatusMessage(null);
    setBusyId(entry.id);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      await deleteAdminWaitlistEntry(token, entry.id);
      setEntries((prev) => prev.filter((e) => e.id !== entry.id));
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
            Travellers waiting on sold-out batches. When seats reopen they are alerted in join
            order; anyone not reached on WhatsApp needs a manual call.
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

      <div aria-live="polite">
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
                    <th className={ADMIN_TABLE_TH}>Status</th>
                    <th className={`${ADMIN_TABLE_TH} text-right`}>Actions</th>
                  </tr>
                </thead>
                <tbody className={`${RT_TBODY} font-body text-body-sm`}>
                  {group.entries.map((entry) => {
                    const statusText = describeWaitlistStatus(entry);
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
                      <td data-label="Status" className={RT_TD}>
                        <span className={statusBadgeClass(statusText)}>{statusText}</span>
                      </td>
                      <td className={RT_TD_ACTIONS}>
                        {onConvertToBooking && (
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
                          disabled={busyId === entry.id}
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
