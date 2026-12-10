import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { deleteAdminWaitlistEntry, fetchAdminWaitlist } from '../../services/adminCmsApi';
import type { AdminWaitlistEntry } from '../../types/admin';
import { describeWaitlistStatus } from '../../utils/waitlistStatus';
import {
  ADMIN_TABLE_ACTION_BTN,
  ADMIN_TABLE_TD,
  ADMIN_TABLE_TH,
  ADMIN_TABLE_THEAD_ROW,
  ADMIN_TABLE_TR,
  ADMIN_TABLE_WRAP,
  statusBadgeClass,
} from './AdminFormPrimitives';

interface AdminWaitlistSectionProps {
  getToken: () => Promise<string | null>;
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
export function AdminWaitlistSection({ getToken }: AdminWaitlistSectionProps) {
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
            className={ADMIN_TABLE_WRAP}
          >
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm px-5 py-3.5 bg-admin-gray-50 border-b border-admin-gray-200/80">
              <h3 className="font-headline text-title-sm text-admin-gray-900">{group.label}</h3>
              <span className="font-mono text-mono-sm text-admin-gray-600 tabular-nums">
                {group.entries.length} waiting ·{' '}
                {group.entries.reduce((sum, e) => sum + e.seatsRequested, 0)} seats wanted ·{' '}
                {group.seatsLeft} free now
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className={ADMIN_TABLE_THEAD_ROW}>
                    <th className={ADMIN_TABLE_TH}>Traveller</th>
                    <th className={ADMIN_TABLE_TH}>Seats</th>
                    <th className={ADMIN_TABLE_TH}>Joined</th>
                    <th className={ADMIN_TABLE_TH}>Status</th>
                    <th className={`${ADMIN_TABLE_TH} text-right`}>Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-admin-gray-100 font-body text-body-sm">
                  {group.entries.map((entry) => {
                    const statusText = describeWaitlistStatus(entry);
                    return (
                    <tr key={entry.id} className={ADMIN_TABLE_TR}>
                      <td className={ADMIN_TABLE_TD}>
                        <div className="font-medium text-admin-gray-900">{entry.name}</div>
                        <div className="font-mono text-mono-sm text-admin-gray-500">
                          {entry.email} • {entry.phone}
                        </div>
                      </td>
                      <td className={`${ADMIN_TABLE_TD} font-mono tabular-nums`}>
                        {entry.seatsRequested}
                      </td>
                      <td className={`${ADMIN_TABLE_TD} text-admin-gray-600`}>
                        {dateFormatter.format(new Date(entry.createdAt))}
                      </td>
                      <td className={ADMIN_TABLE_TD}>
                        <span className={statusBadgeClass(statusText)}>{statusText}</span>
                      </td>
                      <td className={`${ADMIN_TABLE_TD} text-right`}>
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
