import { Laptop, ShieldCheck, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import {
  AdminAuthError,
  fetchAdminSessions,
  revokeAdminSession,
  revokeOtherAdminSessions,
  type AdminSessionSummary,
} from '../../services/adminAuthApi';
import { formatDateTimeIst } from '../../utils/batchLifecycle';
import { AdminChangePasswordPanel } from './AdminChangePasswordPanel';
import { AdminTwoFactorPanel } from './AdminTwoFactorPanel';

interface AdminSessionsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  getToken: () => Promise<string | null>;
  /** Only the platform admin sees the active-devices list and its controls. */
  canViewDevops?: boolean;
}

/**
 * Account-level sign-in sessions drawer reachable by every admin role.
 * Never displays raw user agents or IP addresses.
 */
export function AdminSessionsDrawer({
  isOpen,
  onClose,
  getToken,
  canViewDevops = false,
}: AdminSessionsDrawerProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(isOpen, dialogRef, onClose);

  const [sessions, setSessions] = useState<AdminSessionSummary[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isRevokingOthers, setIsRevokingOthers] = useState(false);
  const loadSeqRef = useRef(0);

  const loadSessions = useCallback(async () => {
    const seq = loadSeqRef.current + 1;
    loadSeqRef.current = seq;
    setIsLoading(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) {
        if (seq === loadSeqRef.current) {
          setError('Session expired. Please sign in again.');
        }
        return;
      }
      const list = await fetchAdminSessions(token);
      if (seq === loadSeqRef.current) {
        setSessions(list);
      }
    } catch (err) {
      if (seq === loadSeqRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to load sign-in sessions.');
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, [getToken]);

  useEffect(() => {
    if (!isOpen || !canViewDevops) return;
    setNotice(null);
    void loadSessions();
  }, [isOpen, canViewDevops, loadSessions]);

  const handleRevokeOne = async (session: AdminSessionSummary) => {
    if (session.current) return;
    if (!window.confirm(`End the sign-in on ${session.deviceLabel}?`)) return;
    setBusyId(session.id);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      if (!token) {
        setError('Session expired. Please sign in again.');
        return;
      }
      await revokeAdminSession(token, session.id);
      setSessions((prev) => prev.filter((item) => item.id !== session.id));
      setNotice(`Ended sign-in on ${session.deviceLabel}.`);
    } catch (err) {
      if (err instanceof AdminAuthError && err.status === 404) {
        // Already ended or expired elsewhere: the outcome the person asked for.
        setSessions((prev) => prev.filter((item) => item.id !== session.id));
        setNotice(`The sign-in on ${session.deviceLabel} had already ended.`);
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to end session.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeOthers = async () => {
    const otherCount = sessions.filter((s) => !s.current).length;
    if (otherCount === 0) return;
    if (
      !window.confirm(
        `Sign out ${otherCount} other active ${otherCount === 1 ? 'device' : 'devices'}? This device will stay signed in.`,
      )
    ) {
      return;
    }
    setIsRevokingOthers(true);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      if (!token) {
        setError('Session expired. Please sign in again.');
        return;
      }
      const res = await revokeOtherAdminSessions(token);
      setSessions((prev) => prev.filter((item) => item.current));
      setNotice(
        res.revokedCount === 0
          ? 'No other active sessions were found.'
          : `Signed out ${res.revokedCount} other ${res.revokedCount === 1 ? 'device' : 'devices'}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign out other devices.');
    } finally {
      setIsRevokingOthers(false);
    }
  };

  if (!isOpen) return null;

  const otherSessionsCount = sessions.filter((s) => !s.current).length;

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-50 flex items-stretch justify-end bg-black/50 backdrop-blur-sm"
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
        aria-labelledby="admin-sessions-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col bg-white shadow-xl border-l border-admin-gray-200 outline-none"
      >
        <header className="flex items-start justify-between gap-3 border-b border-admin-gray-200 px-5 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-admin-green-50 text-admin-green-700">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2
                id="admin-sessions-title"
                className="font-headline text-lg font-semibold text-admin-gray-900 leading-tight"
              >
                Sign-in &amp; security
              </h2>
              <p className="text-xs text-admin-gray-500">
                {canViewDevops
                  ? 'Password, two-factor sign-in and active devices'
                  : 'Password and two-factor sign-in'}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close sign-in and security"
            onClick={onClose}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-5 py-4 flex flex-col gap-4">
          <AdminChangePasswordPanel
            isOpen={isOpen}
            getToken={getToken}
            onOtherSessionsEnded={canViewDevops ? loadSessions : undefined}
          />

          <AdminTwoFactorPanel
            isOpen={isOpen}
            getToken={getToken}
            onOtherSessionsEnded={canViewDevops ? loadSessions : undefined}
          />

          {canViewDevops && (
            <>
              <h3 className="font-label text-sm font-semibold text-admin-gray-900">
                Active devices
              </h3>

          {notice && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800"
            >
              {notice}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800 flex items-center justify-between gap-3"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void loadSessions()}
                className="shrink-0 rounded-lg bg-admin-green-700 px-3 min-h-[44px] md:min-h-[36px] text-xs font-medium text-white hover:bg-admin-green-800"
              >
                Retry
              </button>
            </div>
          )}

          {isLoading ? (
            <div
              aria-busy="true"
              aria-label="Loading sign-in sessions"
              className="flex flex-col gap-3"
            >
              {[1, 2].map((i) => (
                <div
                  key={i}
                  className="h-24 rounded-2xl border border-admin-gray-200 bg-admin-gray-50 animate-pulse"
                />
              ))}
            </div>
          ) : sessions.length === 0 && !error ? (
            <p className="rounded-2xl border border-admin-gray-200 bg-admin-gray-50 p-5 text-center text-sm text-admin-gray-600">
              No active sign-in sessions found.
            </p>
          ) : (
            <ul className="flex flex-col gap-3" aria-label="Active sessions">
              {sessions.map((session) => (
                <li
                  key={session.id}
                  className="rounded-2xl border border-admin-gray-200 bg-admin-gray-50 p-4 flex flex-col gap-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <Laptop
                        className="mt-0.5 h-4 w-4 shrink-0 text-admin-gray-600"
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="font-label text-sm font-semibold text-admin-gray-900 break-words">
                          {session.deviceLabel}
                        </p>
                        <p className="mt-1 text-xs text-admin-gray-600 tabular-nums">
                          Last active: {formatDateTimeIst(session.lastUsedAt)}
                        </p>
                        <p className="text-xs text-admin-gray-500 tabular-nums">
                          Signed in: {formatDateTimeIst(session.createdAt)}
                        </p>
                      </div>
                    </div>
                    {session.current && (
                      <span className="shrink-0 rounded-full bg-admin-green-50 border border-emerald-200 px-2.5 py-1 font-mono text-[11px] font-semibold text-admin-green-800">
                        This device
                      </span>
                    )}
                  </div>

                  {!session.current && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={busyId === session.id || isRevokingOthers}
                        onClick={() => void handleRevokeOne(session)}
                        className="inline-flex min-h-[44px] sm:min-h-[36px] items-center justify-center rounded-xl border border-rose-200 bg-white px-3.5 text-xs font-semibold text-rose-800 hover:bg-rose-50 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
                      >
                        {busyId === session.id ? 'Ending...' : 'End session'}
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
            </>
          )}
        </div>

        <footer className="border-t border-admin-gray-200 px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col gap-2">
          {canViewDevops && otherSessionsCount > 0 && (
            <button
              type="button"
              disabled={isRevokingOthers || busyId !== null}
              onClick={() => void handleRevokeOthers()}
              className="w-full inline-flex min-h-[44px] items-center justify-center rounded-xl border border-rose-200 bg-rose-50 px-4 text-sm font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
            >
              {isRevokingOthers ? 'Signing out others...' : 'Sign out other devices'}
            </button>
          )}
          <p className="text-center text-xs text-admin-gray-500">
            To end this device&apos;s session, use Sign Out.
          </p>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
