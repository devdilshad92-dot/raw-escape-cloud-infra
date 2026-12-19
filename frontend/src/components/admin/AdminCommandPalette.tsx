import { Search } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { searchAdmin } from '../../services/departuresApi';
import type { AdminSearchResultItem } from '../../types/departures';
import type { AdminRoleCapabilities, AdminTabKey } from '../../utils/adminRoles';
import { ADMIN_TAB_LABELS } from '../../utils/adminTabLabels';
import type { AdminBatch, AdminTrip } from '../../types/admin';
import { todayIst } from '../../utils/batchLifecycle';
import { readCommands, type PaletteCommand } from '../../utils/paletteCommands';

interface AdminCommandPaletteProps {
  getToken: () => Promise<string | null>;
  allowedTabs: AdminTabKey[];
  recentTabs?: AdminTabKey[];
  capabilities: AdminRoleCapabilities;
  onOpenTab: (
    tab: AdminTabKey,
    opts?: { batch?: string | null; bookingId?: string | null; bookingRef?: string | null },
  ) => void;
  /** Data already on the page, for typed commands such as "book Goa next Friday". */
  trips?: AdminTrip[];
  batches?: AdminBatch[];
  onStartBooking?: (batchId: string) => void;
}

const NO_TRIPS: AdminTrip[] = [];
const NO_BATCHES: AdminBatch[] = [];

type PaletteEntry =
  | {
      id: string;
      group: 'Commands';
      title: string;
      subtitle: string;
      command: PaletteCommand;
    }
  | {
      id: string;
      group: 'Recent' | 'Bookings' | 'Departures' | 'Leads' | 'Trips' | 'Staff';
      title: string;
      subtitle: string;
      item: AdminSearchResultItem;
    }
  | {
      id: string;
      group: 'Recent' | 'Pages';
      title: string;
      subtitle: string;
      tab: AdminTabKey;
    }
  | {
      id: string;
      group: 'Actions';
      title: string;
      subtitle: string;
      tab: AdminTabKey;
    };

const GROUP_ORDER: PaletteEntry['group'][] = [
  'Commands',
  'Recent',
  'Bookings',
  'Departures',
  'Leads',
  'Trips',
  'Staff',
  'Pages',
  'Actions',
];

function kindToGroup(kind: AdminSearchResultItem['kind']): 'Bookings' | 'Departures' | 'Leads' | 'Trips' | 'Staff' {
  switch (kind) {
    case 'booking':
      return 'Bookings';
    case 'batch':
      return 'Departures';
    case 'lead':
      return 'Leads';
    case 'trip':
      return 'Trips';
    case 'staff':
      return 'Staff';
  }
}

export function AdminCommandPalette({
  getToken,
  allowedTabs,
  recentTabs = [],
  capabilities,
  onOpenTab,
  trips = NO_TRIPS,
  batches = NO_BATCHES,
  onStartBooking,
}: AdminCommandPaletteProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const [remoteResults, setRemoteResults] = useState<AdminSearchResultItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestSeqRef = useRef(0);
  const listId = useId();
  useEscapeKey(isOpen, () => setIsOpen(false));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setCursor(0);
    setRemoteResults([]);
    setSearchError(null);
    inputRef.current?.focus();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      requestSeqRef.current += 1;
      setRemoteResults([]);
      setIsSearching(false);
      setSearchError(null);
      return;
    }

    const controller = new AbortController();
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    setIsSearching(true);
    setSearchError(null);

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const token = await getToken();
          if (!token || controller.signal.aborted || seq !== requestSeqRef.current) return;
          const res = await searchAdmin(token, trimmed, controller.signal);
          if (controller.signal.aborted || seq !== requestSeqRef.current) return;
          setRemoteResults(res.results);
        } catch (err) {
          if (controller.signal.aborted || seq !== requestSeqRef.current) return;
          if (err instanceof DOMException && err.name === 'AbortError') return;
          setSearchError(err instanceof Error ? err.message : 'Search failed.');
          setRemoteResults([]);
        } finally {
          if (!controller.signal.aborted && seq === requestSeqRef.current) {
            setIsSearching(false);
          }
        }
      })();
    }, 250);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isOpen, query, getToken]);

  const actions = useMemo<PaletteEntry[]>(() => {
    const out: PaletteEntry[] = [];
    if (capabilities.canCreateOfflineBookings && allowedTabs.includes('offline')) {
      out.push({
        id: 'action:new-booking',
        group: 'Actions',
        title: 'New booking',
        subtitle: 'Open WhatsApp Desk',
        tab: 'offline',
      });
    }
    if (capabilities.canManageBatches && allowedTabs.includes('batches')) {
      out.push({
        id: 'action:new-batch',
        group: 'Actions',
        title: 'New batch',
        subtitle: 'Open Batches & Capacity',
        tab: 'batches',
      });
    }
    if (capabilities.canManageExpenses && allowedTabs.includes('batches')) {
      out.push({
        id: 'action:log-expense',
        group: 'Actions',
        title: 'Log expense',
        subtitle: 'Open Batches & Capacity ledger',
        tab: 'batches',
      });
    }
    if (allowedTabs.includes('tasks')) {
      out.push({
        id: 'action:new-task',
        group: 'Actions',
        title: 'New task',
        subtitle: 'Open Tasks',
        tab: 'tasks',
      });
    }
    return out;
  }, [capabilities, allowedTabs]);

  const flatEntries = useMemo<PaletteEntry[]>(() => {
    const q = query.trim().toLowerCase();
    const pages: PaletteEntry[] = allowedTabs
      .filter((tab) => {
        if (!q) return true;
        return (
          ADMIN_TAB_LABELS[tab].toLowerCase().includes(q) || tab.toLowerCase().includes(q)
        );
      })
      .map((tab) => ({
        id: `page:${tab}`,
        group: 'Pages' as const,
        title: ADMIN_TAB_LABELS[tab],
        subtitle: 'Open page',
        tab,
      }));

    const matchingActions = q
      ? actions.filter(
          (a) =>
            a.title.toLowerCase().includes(q) || a.subtitle.toLowerCase().includes(q),
        )
      : actions;

    const grouped = new Map<PaletteEntry['group'], PaletteEntry[]>();
    for (const item of remoteResults) {
      const group = kindToGroup(item.kind);
      const list = grouped.get(group) ?? [];
      list.push({
        id: `${item.kind}:${item.id}`,
        group,
        title: item.title,
        subtitle: item.subtitle,
        item,
      });
      grouped.set(group, list);
    }
    const commands = readCommands(query, { trips, batches, allowedTabs, today: todayIst() })
      .filter((c) => !c.startBooking || onStartBooking)
      .map((command) => ({
        id: `command:${command.id}`,
        group: 'Commands' as const,
        title: command.title,
        subtitle: command.subtitle,
        command,
      }));
    if (commands.length > 0) grouped.set('Commands', commands);
    if (pages.length > 0) grouped.set('Pages', pages);
    if (matchingActions.length > 0) grouped.set('Actions', matchingActions);
    if (!q && recentTabs.length > 0) {
      const allowedSet = new Set(allowedTabs);
      const recentEntries: PaletteEntry[] = recentTabs
        .filter((tab) => allowedSet.has(tab))
        .slice(0, 5)
        .map((tab) => ({
          id: `recent:${tab}`,
          group: 'Recent' as const,
          title: ADMIN_TAB_LABELS[tab],
          subtitle: 'Recently visited',
          tab,
        }));
      if (recentEntries.length > 0) grouped.set('Recent', recentEntries);
    }

    const out: PaletteEntry[] = [];
    for (const g of GROUP_ORDER) {
      const items = grouped.get(g);
      if (items) out.push(...items);
    }
    return out;
  }, [allowedTabs, recentTabs, actions, query, remoteResults, trips, batches, onStartBooking]);

  const choose = (entry: PaletteEntry) => {
    if ('command' in entry) {
      const { command } = entry;
      if (command.startBooking && command.batchId) onStartBooking?.(command.batchId);
      else onOpenTab(command.tab, command.batchId ? { batch: command.batchId } : undefined);
    } else if ('item' in entry) {
      const { item } = entry;
      if (item.kind === 'booking') {
        onOpenTab('bookings', { bookingId: item.id, bookingRef: item.reference });
      } else if (item.kind === 'batch') {
        const targetBatch = item.batchId ?? item.id;
        onOpenTab('departures', { batch: targetBatch });
      } else {
        onOpenTab(item.tab as AdminTabKey);
      }
    } else {
      onOpenTab(entry.tab);
    }
    setIsOpen(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        aria-keyshortcuts="Meta+K Control+K"
        aria-label="Search admin"
        className="inline-flex min-h-[44px] md:min-h-[40px] items-center gap-1.5 rounded-full border border-admin-gray-200 bg-white px-3 font-mono text-[12px] text-admin-gray-600 hover:bg-admin-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
      >
        <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">⌘K Search</span>
      </button>

      {/* Rendered on <body>: the blurred sticky header would otherwise trap and clip it. */}
      {isOpen && createPortal(
        <div
          className="admin-studio fixed inset-0 z-50 flex items-stretch justify-center bg-admin-gray-900/40 backdrop-blur-sm sm:items-start sm:px-3 sm:pt-[10vh]"
          role="presentation"
          onClick={() => setIsOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Search admin"
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full flex-col overflow-hidden bg-white shadow-xl sm:h-auto sm:max-h-[80vh] sm:max-w-lg sm:rounded-2xl sm:border sm:border-admin-gray-200"
          >
            <div className="flex items-center gap-2 border-b border-admin-gray-200 px-4">
              <Search className="h-4 w-4 shrink-0 text-admin-gray-500" aria-hidden="true" />
              <input
                ref={inputRef}
                role="combobox"
                aria-expanded="true"
                aria-controls={listId}
                aria-activedescendant={
                  flatEntries[cursor] ? `${listId}-${flatEntries[cursor].id}` : undefined
                }
                aria-label="Search bookings, departures, leads, trips, staff, or pages"
                value={query}
                placeholder="Search, or type “departures next week”"
                onChange={(e) => {
                  setQuery(e.target.value);
                  setCursor(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setCursor((c) => Math.min(c + 1, Math.max(flatEntries.length - 1, 0)));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setCursor((c) => Math.max(c - 1, 0));
                  } else if (e.key === 'Enter' && flatEntries[cursor]) {
                    e.preventDefault();
                    choose(flatEntries[cursor]);
                  }
                }}
                className="studio-raw min-h-[52px] flex-1 border-0 bg-transparent text-base text-admin-gray-900 outline-none"
              />
              <button
                type="button"
                aria-label="Close search"
                onClick={() => setIsOpen(false)}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg bg-admin-gray-100 px-2 font-mono text-[11px] text-admin-gray-600 sm:min-h-[32px] sm:min-w-0 sm:rounded sm:py-1"
              >
                ESC
              </button>
            </div>

            {isSearching && (
              <p className="border-b border-admin-gray-100 px-4 py-1.5 font-mono text-[11px] text-admin-gray-500">
                Searching…
              </p>
            )}
            {searchError && (
              <p role="alert" className="border-b border-error-container bg-error-container/30 px-4 py-2 text-xs text-danger-ink">
                {searchError}
              </p>
            )}

            <ul
              id={listId}
              role="listbox"
              aria-label="Search results"
              className="flex-1 overflow-y-auto p-1.5 sm:max-h-[55vh]"
            >
              {flatEntries.length === 0 && !isSearching && (
                <li className="px-3 py-4 text-center text-sm text-admin-gray-500">
                  No matching results.
                </li>
              )}
              {flatEntries.map((entry, idx) => {
                const showHeader = idx === 0 || flatEntries[idx - 1].group !== entry.group;
                return (
                  <li key={entry.id} role="presentation" className="list-none">
                    {showHeader && (
                      <div className="px-3 pb-1 pt-2.5 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-admin-gray-500">
                        {entry.group}
                      </div>
                    )}
                    <div
                      id={`${listId}-${entry.id}`}
                      role="option"
                      aria-selected={idx === cursor}
                      onMouseEnter={() => setCursor(idx)}
                      onClick={() => choose(entry)}
                      className={`flex min-h-[44px] cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm ${
                        idx === cursor
                          ? 'bg-admin-green-50 text-admin-gray-900'
                          : 'text-admin-gray-700'
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-semibold">{entry.title}</span>
                        <span className="block truncate text-xs text-admin-gray-500">
                          {entry.subtitle}
                        </span>
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
