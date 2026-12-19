import { AnimatePresence, motion } from 'framer-motion';
import {
  ExternalLink,
  Globe,
  Landmark,
  LogOut,
  MessageSquareText,
  Mountain,
  Pin,
  ShieldCheck,
  Ticket,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { SURFACE_ENTER_TRANSITION, SURFACE_EXIT_TRANSITION } from '../../styles/motion';
import type { AdminProfile } from '../../types/admin';
import type { AdminTableDensity } from '../../utils/adminPreferences';
import type { AdminTabKey } from '../../utils/adminRoles';
import { ADMIN_TAB_LABELS } from '../../utils/adminTabLabels';
import type { AdminThemePreference } from '../../utils/adminTheme';
import type { AdminWorkspace, AdminWorkspaceKey } from '../../utils/adminWorkspaces';
import { CloseIcon, RawEscapeMark } from '../common/Icons';
import { AdminThemeToggle } from './AdminThemeToggle';

const WORKSPACE_ICONS: Record<AdminWorkspaceKey, LucideIcon> = {
  desk: MessageSquareText,
  bookings: Ticket,
  trips: Mountain,
  money: Landmark,
  website: Globe,
};

interface AdminNavProps {
  admin: AdminProfile;
  siteTitle?: string | null;
  workspaces: AdminWorkspace[];
  activeWorkspace: AdminWorkspaceKey;
  onSelectWorkspace: (key: AdminWorkspaceKey) => void;
  onSignOut: () => void;
  pinnedTabs?: AdminTabKey[];
  activeTab?: AdminTabKey;
  onSelectTab?: (tab: AdminTabKey) => void;
  onOpenSessions?: () => void;
  themePreference?: AdminThemePreference;
  onChangeTheme?: (next: AdminThemePreference) => void;
  tableDensity?: AdminTableDensity;
  onChangeDensity?: (next: AdminTableDensity) => void;
}

function navItemClass(selected: boolean): string {
  const base =
    'w-full flex items-center gap-2.5 text-left px-3 min-h-[40px] rounded-xl font-label text-label-sm transition-colors';
  return selected
    ? `${base} bg-admin-green-700 text-white`
    : `${base} text-admin-gray-600 hover:bg-admin-gray-100 hover:text-admin-gray-900`;
}

function Brand({ siteTitle }: { siteTitle?: string | null }) {
  return (
    <div className="flex items-center gap-gutter-sm px-1">
      <div className="w-9 h-9 rounded-full bg-admin-green-700 text-white flex items-center justify-center shrink-0">
        <RawEscapeMark className="w-4 h-4" />
      </div>
      <div className="flex flex-col min-w-0">
        <span className="font-admin-display text-[15px] font-semibold text-admin-gray-900 leading-tight truncate">
          {siteTitle ?? 'Operations CMS'}
        </span>
        <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-admin-gold-800 leading-tight">
          Command Center
        </span>
      </div>
    </div>
  );
}

function WorkspaceList({
  workspaces,
  activeWorkspace,
  onSelect,
  itemClassName = '',
}: {
  workspaces: AdminWorkspace[];
  activeWorkspace: AdminWorkspaceKey;
  onSelect: (key: AdminWorkspaceKey) => void;
  itemClassName?: string;
}) {
  return (
    <>
      {workspaces.map((ws) => {
        const Icon = WORKSPACE_ICONS[ws.key];
        const selected = ws.key === activeWorkspace;
        return (
          <div key={ws.key} className="flex flex-col gap-1">
            <span className="px-3 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-admin-gray-500">
              {ws.group}
            </span>
            <button
              type="button"
              aria-current={selected ? 'page' : undefined}
              onClick={() => onSelect(ws.key)}
              className={`${navItemClass(selected)} ${itemClassName}`}
            >
              <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.8} aria-hidden />
              <span className="truncate">{ws.label}</span>
            </button>
          </div>
        );
      })}
    </>
  );
}

function PinnedTabList({
  pinnedTabs = [],
  activeTab,
  onSelectTab,
}: {
  pinnedTabs?: AdminTabKey[];
  activeTab?: AdminTabKey;
  onSelectTab?: (tab: AdminTabKey) => void;
}) {
  if (!onSelectTab || pinnedTabs.length === 0) return null;
  return (
    <div className="flex flex-col gap-1 pb-2 border-b border-admin-gray-200">
      <span className="px-3 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-admin-gray-500">
        Pinned
      </span>
      {pinnedTabs.map((tab) => {
        const selected = tab === activeTab;
        return (
          <button
            key={tab}
            type="button"
            aria-current={selected ? 'page' : undefined}
            onClick={() => onSelectTab(tab)}
            className={navItemClass(selected)}
          >
            <Pin className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} aria-hidden />
            <span className="truncate">{ADMIN_TAB_LABELS[tab]}</span>
          </button>
        );
      })}
    </div>
  );
}

function AccountFooter({
  admin,
  onSignOut,
  onOpenSessions,
  themePreference,
  onChangeTheme,
  tableDensity,
  onChangeDensity,
}: Pick<
  AdminNavProps,
  | 'admin'
  | 'onSignOut'
  | 'onOpenSessions'
  | 'themePreference'
  | 'onChangeTheme'
  | 'tableDensity'
  | 'onChangeDensity'
>) {
  return (
    <div className="pt-gutter-md border-t border-admin-gray-200 flex flex-col gap-gutter-xs">
      <div className="px-1 flex flex-col gap-0.5 min-w-0">
        <span className="font-label text-label-sm text-admin-gray-900 truncate">{admin.fullName}</span>
        <span className="font-mono text-mono-sm text-admin-gray-500 truncate">{admin.role}</span>
      </div>
      {themePreference && onChangeTheme && (
        <AdminThemeToggle value={themePreference} onChange={onChangeTheme} compact />
      )}
      {tableDensity && onChangeDensity && (
        <div
          role="group"
          aria-label="Table density"
          className="inline-flex w-full items-center gap-1 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-1"
        >
          {(['comfortable', 'compact'] as const).map((mode) => {
            const selected = tableDensity === mode;
            return (
              <button
                key={mode}
                type="button"
                aria-pressed={selected}
                onClick={() => onChangeDensity(mode)}
                className={`flex-1 min-h-[44px] sm:min-h-[32px] rounded-lg px-2 font-label text-[11px] font-medium capitalize transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600 ${
                  selected
                    ? 'bg-admin-green-700 text-white'
                    : 'text-admin-gray-600 hover:bg-admin-gray-100 hover:text-admin-gray-900'
                }`}
              >
                {mode}
              </button>
            );
          })}
        </div>
      )}
      {onOpenSessions && (
        <button
          type="button"
          onClick={onOpenSessions}
          className="flex items-center gap-2 min-h-[44px] sm:min-h-[40px] px-3 rounded-xl border border-admin-gray-200 bg-white text-admin-gray-900 hover:bg-admin-gray-100 font-label text-label-sm transition-colors"
        >
          <span className="flex-1 text-left">Sign-in &amp; security</span>
          <ShieldCheck className="h-4 w-4" aria-hidden />
        </button>
      )}
      <Link
        to="/"
        className="flex items-center gap-2 min-h-[40px] px-3 rounded-xl bg-white border border-admin-gray-200 text-admin-gray-900 hover:bg-admin-gray-100 font-label text-label-sm transition-colors"
      >
        <span className="flex-1">View Live Storefront</span>
        <ExternalLink className="h-4 w-4" aria-hidden />
      </Link>
      <button
        type="button"
        onClick={onSignOut}
        className="flex items-center gap-2 min-h-[40px] px-3 rounded-xl border border-admin-gray-200 bg-white text-admin-gray-900 hover:bg-admin-gray-100 font-label text-label-sm transition-colors"
      >
        <span className="flex-1 text-left">Sign Out</span>
        <LogOut className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}

/**
 * Command Center sidebar (Stitch): five grouped operational workspaces, shown from 1024px up.
 * Smaller screens use `AdminBottomNav` plus `AdminNavDrawer` for account actions.
 */
export function AdminSidebar({
  admin,
  siteTitle,
  workspaces,
  activeWorkspace,
  onSelectWorkspace,
  onSignOut,
  pinnedTabs,
  activeTab,
  onSelectTab,
  onOpenSessions,
  themePreference,
  onChangeTheme,
  tableDensity,
  onChangeDensity,
}: AdminNavProps) {
  return (
    <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 lg:sticky lg:top-0 lg:h-screen lg:overflow-y-auto bg-white border-r border-admin-gray-200 px-gutter-md py-gutter-lg justify-between gap-gutter-lg">
      <div className="flex flex-col gap-gutter-lg">
        <Brand siteTitle={siteTitle} />
        <nav aria-label="Admin sections" className="flex flex-col gap-gutter-md">
          <PinnedTabList
            pinnedTabs={pinnedTabs}
            activeTab={activeTab}
            onSelectTab={onSelectTab}
          />
          <WorkspaceList
            workspaces={workspaces}
            activeWorkspace={activeWorkspace}
            onSelect={onSelectWorkspace}
          />
        </nav>
      </div>
      <AccountFooter
        admin={admin}
        onSignOut={onSignOut}
        onOpenSessions={onOpenSessions}
        themePreference={themePreference}
        onChangeTheme={onChangeTheme}
        tableDensity={tableDensity}
        onChangeDensity={onChangeDensity}
      />
    </aside>
  );
}

/** Fixed mobile thumb-bar with the five operational domains (Stitch mobile screens). */
export function AdminBottomNav({
  workspaces,
  activeWorkspace,
  onSelectWorkspace,
}: Pick<AdminNavProps, 'workspaces' | 'activeWorkspace' | 'onSelectWorkspace'>) {
  return (
    <nav
      aria-label="Admin sections (thumb bar)"
      className="lg:hidden fixed inset-x-0 bottom-0 z-40 bg-white/95 backdrop-blur-md border-t border-admin-gray-200 px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]"
    >
      <div
        className="mx-auto grid max-w-md gap-1"
        style={{ gridTemplateColumns: `repeat(${workspaces.length}, minmax(0, 1fr))` }}
      >
        {workspaces.map((ws) => {
          const Icon = WORKSPACE_ICONS[ws.key];
          const selected = ws.key === activeWorkspace;
          return (
            <button
              key={ws.key}
              type="button"
              aria-current={selected ? 'page' : undefined}
              aria-label={ws.label}
              onClick={() => onSelectWorkspace(ws.key)}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl transition-colors ${
                selected
                  ? 'bg-admin-green-50 text-admin-green-700'
                  : 'text-admin-gray-600 hover:bg-admin-gray-100'
              }`}
            >
              <Icon className="h-5 w-5" strokeWidth={1.8} aria-hidden />
              <span className="font-label text-[11px] font-semibold leading-none" aria-hidden>
                {ws.shortLabel}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

/** Horizontal sub-pills for the active workspace (scrollable on phones). */
export function AdminWorkspacePills({
  workspace,
  activeTab,
  onSelectTab,
}: {
  workspace: AdminWorkspace;
  activeTab: AdminTabKey;
  onSelectTab: (tab: AdminTabKey) => void;
}) {
  const navRef = useRef<HTMLElement>(null);
  // On phones the row scrolls sideways: keep the open tab's pill visible.
  useEffect(() => {
    const nav = navRef.current;
    const pill = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !pill) return;
    const offset = pill.getBoundingClientRect().left - nav.getBoundingClientRect().left;
    nav.scrollLeft += offset - (nav.clientWidth - pill.offsetWidth) / 2;
  }, [activeTab, workspace.key]);

  if (workspace.pills.length < 2) return null;
  return (
    <nav
      ref={navRef}
      aria-label={`${workspace.label} sub-navigation`}
      className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none]"
    >
      {workspace.pills.map((p) => {
        const selected = p.tabs.includes(activeTab);
        return (
          <button
            key={p.label}
            type="button"
            aria-current={selected ? 'page' : undefined}
            onClick={() => onSelectTab(p.tabs[0])}
            className={`shrink-0 whitespace-nowrap rounded-full px-3.5 min-h-[44px] md:min-h-[34px] font-label text-label-sm transition-colors ${
              selected
                ? 'bg-admin-green-700 text-white'
                : 'bg-white border border-admin-gray-200 text-admin-gray-600 hover:text-admin-gray-900'
            }`}
          >
            {p.label}
          </button>
        );
      })}
    </nav>
  );
}

interface AdminNavDrawerProps extends AdminNavProps {
  isOpen: boolean;
  onClose: () => void;
  /** Phones have no pin button in the header, so the menu offers it for the open page. */
  onTogglePin?: (tab: AdminTabKey) => void;
  pinnedLimitReached?: boolean;
}

/** Slide-over menu below 1024px: every workspace plus account actions. */
export function AdminNavDrawer({
  isOpen,
  onClose,
  onTogglePin,
  pinnedLimitReached = false,
  admin,
  siteTitle,
  workspaces,
  activeWorkspace,
  onSelectWorkspace,
  onSignOut,
  pinnedTabs,
  activeTab,
  onSelectTab,
  onOpenSessions,
  themePreference,
  onChangeTheme,
  tableDensity,
  onChangeDensity,
}: AdminNavDrawerProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEscapeKey(isOpen, onClose);

  useEffect(() => {
    if (isOpen) closeRef.current?.focus();
  }, [isOpen]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="lg:hidden fixed inset-0 z-50">
          <motion.div
            aria-hidden="true"
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={SURFACE_EXIT_TRANSITION}
            className="absolute inset-0 bg-admin-gray-900/40 backdrop-blur-sm"
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Admin navigation"
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={SURFACE_ENTER_TRANSITION}
            className="absolute inset-y-0 left-0 w-[min(20rem,86vw)] bg-white/95 backdrop-blur-md border-r border-admin-gray-200 shadow-xl flex flex-col gap-gutter-md px-3 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]"
          >
            <div className="flex items-center justify-between gap-gutter-sm">
              <Brand siteTitle={siteTitle} />
              <button
                ref={closeRef}
                type="button"
                aria-label="Close admin navigation"
                onClick={onClose}
                className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-admin-gray-50 hover:bg-admin-gray-100"
              >
                <CloseIcon className="w-5 h-5" />
              </button>
            </div>
            <nav
              aria-label="Admin sections (menu)"
              className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-gutter-md"
            >
              <PinnedTabList
                pinnedTabs={pinnedTabs}
                activeTab={activeTab}
                onSelectTab={
                  onSelectTab
                    ? (tab) => {
                        onSelectTab(tab);
                        onClose();
                      }
                    : undefined
                }
              />
              {onTogglePin && activeTab && (
                <button
                  type="button"
                  disabled={pinnedLimitReached && !pinnedTabs?.includes(activeTab)}
                  onClick={() => onTogglePin(activeTab)}
                  className="sm:hidden flex min-h-[44px] items-center gap-2 rounded-xl border border-admin-gray-200 px-3 text-left font-label text-label-sm text-admin-gray-700 disabled:opacity-60"
                >
                  <Pin className="h-4 w-4 shrink-0" aria-hidden />
                  <span className="truncate">
                    {pinnedTabs?.includes(activeTab)
                      ? `Unpin ${ADMIN_TAB_LABELS[activeTab]}`
                      : pinnedLimitReached
                        ? 'Pin limit reached. Unpin a page first.'
                        : `Pin ${ADMIN_TAB_LABELS[activeTab]}`}
                  </span>
                </button>
              )}
              <WorkspaceList
                workspaces={workspaces}
                activeWorkspace={activeWorkspace}
                onSelect={(key) => {
                  onSelectWorkspace(key);
                  onClose();
                }}
                itemClassName="min-h-[44px]"
              />
            </nav>
            <AccountFooter
              admin={admin}
              onSignOut={onSignOut}
              onOpenSessions={
                onOpenSessions
                  ? () => {
                      onClose();
                      onOpenSessions();
                    }
                  : undefined
              }
              themePreference={themePreference}
              onChangeTheme={onChangeTheme}
              tableDensity={tableDensity}
              onChangeDensity={onChangeDensity}
            />
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
