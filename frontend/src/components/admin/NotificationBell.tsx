import { Bell, CheckCheck, Lock, Settings2 } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AdminAuthError } from '../../services/adminAuthApi';
import {
  fetchAdminNotifications,
  markAdminNotificationsRead,
} from '../../services/productivityApi';
import {
  fetchNotificationPreferences,
  updateNotificationPreferences,
} from '../../services/staffOpsApi';
import type { AdminNotification } from '../../types/productivity';
import type { NotificationPreferenceItem } from '../../types/staffOps';
import { formatDateTimeIst } from '../../utils/batchLifecycle';
import type { AdminTabKey } from '../../utils/adminRoles';

interface NotificationBellProps {
  getToken: () => Promise<string | null>;
  onOpenNotification: (tab: AdminTabKey, batchId?: string | null) => void;
}

const POLL_INTERVAL_MS = 60_000;

export function NotificationBell({ getToken, onOpenNotification }: NotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<AdminNotification[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stopped, setStopped] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);
  const [prefs, setPrefs] = useState<NotificationPreferenceItem[]>([]);
  const [prefsLoading, setPrefsLoading] = useState(false);
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [prefsError, setPrefsError] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  const load = useCallback(
    async (opts?: { silent?: boolean; signal?: AbortSignal }) => {
      if (stopped) return;
      if (!opts?.silent) setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token) return;
        const data = await fetchAdminNotifications(token, 20, opts?.signal);
        setUnread(data.unread);
        setItems(data.items);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (err instanceof AdminAuthError && err.status === 401) {
          setStopped(true);
          return;
        }
        if (!opts?.silent) {
          setError(err instanceof Error ? err.message : 'Unable to load notifications.');
        }
      } finally {
        if (!opts?.silent && !opts?.signal?.aborted) setIsLoading(false);
      }
    },
    [getToken, stopped],
  );

  // Initial fetch + 60s poll ONLY while document is visible; stop permanently on 401.
  useEffect(() => {
    if (stopped) return;
    const controller = new AbortController();
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      void load({ silent: true, signal: controller.signal });
    }

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void load({ silent: true });
      }
    }, POLL_INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void load({ silent: true });
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [load, stopped]);

  // Close panel on outside click or Escape.
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleMarkRead = async (ids: string[]) => {
    try {
      const token = await getToken();
      if (!token) return;
      const res = await markAdminNotificationsRead(token, { ids });
      setUnread(res.unread);
      const now = new Date().toISOString();
      setItems((prev) =>
        prev.map((n) => (ids.includes(n.id) && !n.readAt ? { ...n, readAt: now } : n)),
      );
    } catch (err) {
      if (err instanceof AdminAuthError && err.status === 401) {
        setStopped(true);
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to mark notification read.');
    }
  };

  const handleMarkAllRead = async () => {
    try {
      const token = await getToken();
      if (!token) return;
      const res = await markAdminNotificationsRead(token, { all: true });
      setUnread(res.unread);
      const now = new Date().toISOString();
      setItems((prev) => prev.map((n) => (n.readAt ? n : { ...n, readAt: now })));
    } catch (err) {
      if (err instanceof AdminAuthError && err.status === 401) {
        setStopped(true);
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to mark all read.');
    }
  };

  const handleClickItem = (item: AdminNotification) => {
    if (!item.readAt) {
      void handleMarkRead([item.id]);
    }
    setOpen(false);
    onOpenNotification(item.tab as AdminTabKey, item.batchId);
  };

  const loadPrefs = useCallback(async () => {
    setPrefsLoading(true);
    setPrefsError(null);
    try {
      const token = await getToken();
      if (!token) return;
      const res = await fetchNotificationPreferences(token);
      setPrefs(res.items);
    } catch (err) {
      setPrefsError(err instanceof Error ? err.message : 'Unable to load preferences.');
    } finally {
      setPrefsLoading(false);
    }
  }, [getToken]);

  const handleTogglePref = async (kind: string) => {
    if (prefsSaving) return;
    const current = prefs.find((p) => p.kind === kind);
    if (!current || current.locked) return;
    const nextMuted = prefs
      .filter((p) => !p.locked && (p.kind === kind ? current.enabled : !p.enabled))
      .map((p) => p.kind);
    setPrefsSaving(true);
    setPrefsError(null);
    try {
      const token = await getToken();
      if (!token) return;
      const res = await updateNotificationPreferences(token, nextMuted);
      setPrefs(res.items);
    } catch (err) {
      setPrefsError(err instanceof Error ? err.message : 'Unable to save preferences.');
    } finally {
      setPrefsSaving(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-label={unread > 0 ? `Notifications (${unread} unread)` : 'Notifications'}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => {
          const next = !open;
          setOpen(next);
          setShowPrefs(false);
          if (next) void load();
        }}
        className="relative inline-flex h-[44px] w-[44px] md:h-[40px] md:w-[40px] items-center justify-center rounded-full border border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unread > 0 && (
          <span
            data-testid="notification-unread-badge"
            className="absolute -right-0.5 -top-0.5 inline-flex min-w-[18px] h-[18px] items-center justify-center rounded-full bg-rose-600 px-1 font-mono text-[10px] font-bold text-white tabular-nums"
          >
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          id={panelId}
          role="region"
          aria-label="Notifications panel"
          className="fixed inset-x-3 top-16 z-50 flex max-h-[75dvh] flex-col overflow-hidden rounded-2xl border border-admin-gray-200 bg-white shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96 sm:max-h-[70vh]"
        >
          <div className="flex items-center justify-between gap-2 border-b border-admin-gray-200 px-4 py-2.5">
            <h2 className="text-sm font-semibold text-admin-gray-900">
              {showPrefs
                ? 'Choose what you get'
                : `Notifications${unread > 0 ? ` (${unread} unread)` : ''}`}
            </h2>
            <div className="flex items-center gap-1">
              {!showPrefs && unread > 0 && (
                <button
                  type="button"
                  onClick={() => void handleMarkAllRead()}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2 text-xs font-semibold text-admin-green-800 hover:bg-admin-green-50"
                >
                  <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Mark all read</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const next = !showPrefs;
                  setShowPrefs(next);
                  if (next) void loadPrefs();
                }}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2 text-xs font-semibold text-admin-gray-700 hover:bg-admin-gray-100"
              >
                <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{showPrefs ? 'Back' : 'Choose what you get'}</span>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">
            {showPrefs ? (
              <div className="p-3 space-y-2">
                {prefsLoading && (
                  <p aria-busy="true" className="px-2 py-6 text-center text-sm text-admin-gray-500">
                    Loading preferences…
                  </p>
                )}
                {prefsError && (
                  <div
                    role="alert"
                    className="flex items-center justify-between gap-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-800"
                  >
                    <span>{prefsError}</span>
                    <button
                      type="button"
                      onClick={() => void loadPrefs()}
                      className="min-h-[44px] rounded-lg border border-rose-300 bg-white px-2 text-xs font-semibold"
                    >
                      Retry
                    </button>
                  </div>
                )}
                {!prefsLoading && prefs.length > 0 && (
                  <ul className="divide-y divide-admin-gray-100">
                    {prefs.map((item) => (
                      <li key={item.kind} className="flex items-start justify-between gap-3 py-2.5 px-1">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-admin-gray-900">{item.label}</p>
                          <p className="text-xs text-admin-gray-500">{item.description}</p>
                        </div>
                        {item.locked ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-admin-gray-100 px-2.5 py-1 text-[11px] font-semibold text-admin-gray-700">
                            <Lock className="h-3 w-3" aria-hidden="true" />
                            Always on
                          </span>
                        ) : (
                          <button
                            type="button"
                            role="switch"
                            aria-checked={item.enabled}
                            aria-label={item.label}
                            disabled={prefsSaving}
                            onClick={() => void handleTogglePref(item.kind)}
                            className={`relative inline-flex h-[44px] min-w-[60px] shrink-0 items-center justify-center rounded-lg px-2 text-xs font-semibold disabled:opacity-50 ${
                              item.enabled
                                ? 'bg-admin-green-700 text-white'
                                : 'border border-admin-gray-300 bg-white text-admin-gray-700'
                            }`}
                          >
                            {item.enabled ? 'On' : 'Muted'}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : (
            <>
            {isLoading && (
              <p aria-busy="true" className="px-4 py-6 text-center text-sm text-admin-gray-500">
                Loading notifications…
              </p>
            )}
            {error && (
              <div role="alert" className="flex items-center justify-between gap-2 px-4 py-3 text-sm text-rose-800 bg-rose-50">
                <span>{error}</span>
                <button
                  type="button"
                  onClick={() => void load()}
                  className="min-h-[44px] rounded-lg border border-rose-300 bg-white px-2.5 text-xs font-semibold"
                >
                  Retry
                </button>
              </div>
            )}
            {!isLoading && !error && items.length === 0 && (
              <p className="px-4 py-8 text-center text-sm text-admin-gray-500">
                You are all caught up.
              </p>
            )}
            {!isLoading && items.length > 0 && (
              <ul className="divide-y divide-admin-gray-100">
                {items.map((item) => {
                  const isUnread = !item.readAt;
                  return (
                    <li
                      key={item.id}
                      className={`flex items-start gap-2 px-4 py-3 ${
                        isUnread ? 'bg-admin-green-50/40' : 'bg-white'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleClickItem(item)}
                        className="min-w-0 flex-1 text-left space-y-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600 rounded"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isUnread && (
                            <span className="rounded bg-admin-green-700 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-white">
                              Unread
                            </span>
                          )}
                          <span className="text-sm font-medium text-admin-gray-900 break-words">
                            {item.title}
                          </span>
                        </div>
                        <p className="font-mono text-[11px] text-admin-gray-500 tabular-nums">
                          {formatDateTimeIst(item.createdAt)}
                        </p>
                      </button>
                      {isUnread && (
                        <button
                          type="button"
                          onClick={() => void handleMarkRead([item.id])}
                          className="min-h-[44px] shrink-0 rounded-lg border border-admin-gray-200 bg-white px-2 text-[11px] font-semibold text-admin-gray-700 hover:bg-admin-gray-100"
                        >
                          Mark read
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
