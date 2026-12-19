import { useEffect, useId, useState } from 'react';
import {
  fetchOnlineBookingStatus,
  updateOnlineBookingStatus,
} from '../../services/adminCmsApi';
import type { OnlineBookingStatus } from '../../types/admin';
import { AdminPauseList } from './AdminPauseList';

interface AdminOnlineBookingSwitchProps {
  getToken: () => Promise<string | null>;
  canManage: boolean;
  /** Points and travel credit belong to the super admin. */
  isSuperAdmin?: boolean;
}

const HELPER_TEXT =
  'Pausing stops new website reservations only. Existing bookings, payments and offline bookings keep working.';

/**
 * Operations kill-switch for new website reservations (`/api/admin/online-booking`).
 * Stored separately from general CMS settings so stale CMS saves cannot undo a pause.
 */
export function AdminOnlineBookingSwitch({
  getToken,
  canManage,
  isSuperAdmin = false,
}: AdminOnlineBookingSwitchProps) {
  const inputId = useId();
  const [status, setStatus] = useState<OnlineBookingStatus | null>(null);
  const [message, setMessage] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function load() {
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token) {
          throw new Error('Administrator session expired. Please sign in again.');
        }
        const data = await fetchOnlineBookingStatus(token, controller.signal);
        if (typeof data?.enabled !== 'boolean') {
          throw new Error('Unable to load online booking status.');
        }
        if (!active) return;
        setStatus(data);
        setMessage(data.message ?? '');
      } catch (err) {
        if (!active || (err instanceof Error && err.name === 'AbortError')) return;
        setStatus(null);
        setError(
          err instanceof Error ? err.message : 'Unable to load online booking status.',
        );
      } finally {
        if (active) setIsLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [getToken]);

  async function save(enabled: boolean, successText: string) {
    setIsSaving(true);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      if (!token) {
        throw new Error('Administrator session expired. Please sign in again.');
      }
      const next = await updateOnlineBookingStatus(token, {
        enabled,
        message: message.trim() || null,
      });
      setStatus(next);
      setMessage(next.message ?? '');
      setNotice(successText);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to update online booking status.',
      );
    } finally {
      setIsSaving(false);
    }
  }

  const isPaused = status?.enabled === false;
  const isOpen = status?.enabled === true;

  return (
    <section
      aria-labelledby={`${inputId}-heading`}
      className="mb-6 rounded-2xl border border-admin-gray-200/85 bg-white p-5 shadow-[0_2px_12px_rgba(11,31,23,0.04)]"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2
              id={`${inputId}-heading`}
              className="font-admin-sans text-lg font-bold tracking-tight text-admin-gray-900"
            >
              Online booking
            </h2>
            {isLoading && (
              <span className="inline-flex items-center rounded-full bg-admin-gray-100 px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gray-600">
                Loading…
              </span>
            )}
            {!isLoading && isOpen && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-admin-green-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-green-700">
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-admin-green-600" />
                Open
              </span>
            )}
            {!isLoading && isPaused && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-amber-800">
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-amber-700" />
                Paused
              </span>
            )}
          </div>
          <p className="font-body text-sm text-admin-gray-600">{HELPER_TEXT}</p>
        </div>
      </div>

      {error && (
        <p
          role="alert"
          className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 font-body text-sm text-amber-900"
        >
          {error}
        </p>
      )}

      {notice && (
        <p
          role="status"
          className="mt-3 rounded-lg border border-admin-green-200 bg-admin-green-50 px-3.5 py-2.5 font-body text-sm text-admin-green-800"
        >
          {notice}
        </p>
      )}

      {!canManage && !isLoading && isPaused && status?.message && (
        <p className="mt-3 font-body text-sm text-admin-gray-700">
          Customer message: {status.message}
        </p>
      )}

      {canManage && !isLoading && status !== null && (
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
          <label htmlFor={inputId} className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="font-label text-label-sm text-admin-gray-600">
              Message shown to customers
            </span>
            <input
              id={inputId}
              type="text"
              maxLength={300}
              disabled={isSaving}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Optional note shown when online booking is paused"
              className="min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3.5 font-body text-base text-admin-gray-900 placeholder:text-admin-gray-400 focus:border-admin-green-700 focus:outline-none disabled:bg-admin-gray-50 disabled:text-admin-gray-500"
            />
          </label>

          <div className="flex flex-wrap items-center gap-2">
            {isPaused && (
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void save(false, 'Paused message saved.')}
                className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-admin-gray-300 bg-white px-4 font-label text-label-md font-semibold text-admin-gray-800 transition-colors hover:border-admin-green-700 hover:text-admin-green-800 disabled:opacity-50"
              >
                {isSaving ? 'Saving…' : 'Save message'}
              </button>
            )}
            <button
              type="button"
              disabled={isSaving}
              onClick={() =>
                isPaused
                  ? void save(true, 'Online booking resumed.')
                  : void save(false, 'Online booking paused.')
              }
              className={
                isPaused
                  ? 'inline-flex min-h-[44px] items-center justify-center rounded-lg bg-admin-green-700 px-4 font-label text-label-md font-semibold text-white transition-colors hover:bg-admin-green-800 disabled:opacity-50'
                  : 'inline-flex min-h-[44px] items-center justify-center rounded-lg border border-amber-700 bg-amber-100 px-4 font-label text-label-md font-semibold text-amber-900 transition-colors hover:bg-amber-200 disabled:opacity-50'
              }
            >
              {isSaving
                ? 'Saving…'
                : isPaused
                  ? 'Resume online booking'
                  : 'Pause online booking'}
            </button>
          </div>
        </div>
      )}

      {!isLoading && status !== null && (
        <AdminPauseList
          status={status}
          getToken={getToken}
          canManage={canManage}
          isSuperAdmin={isSuperAdmin}
          onChange={setStatus}
        />
      )}
    </section>
  );
}
