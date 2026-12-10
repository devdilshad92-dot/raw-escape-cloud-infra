import { AnimatePresence, motion } from 'framer-motion';
import {
  CalendarCheck,
  CircleHelp,
  CloudUpload,
  Contact,
  ExternalLink,
  Hourglass,
  Images,
  LayoutDashboard,
  LogOut,
  MessageSquareText,
  MessagesSquare,
  Mountain,
  PanelsTopLeft,
  ScrollText,
  Star,
  Ticket,
  TicketPercent,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { SURFACE_ENTER_TRANSITION, SURFACE_EXIT_TRANSITION } from '../../styles/motion';
import type { AdminProfile } from '../../types/admin';
import type { AdminTabKey } from '../../utils/adminRoles';
import { ADMIN_TAB_LABELS } from '../../utils/adminTabLabels';
import { CloseIcon, RawEscapeMark } from '../common/Icons';

interface AdminSidebarProps {
  admin: AdminProfile;
  siteTitle?: string | null;
  allowedTabs: AdminTabKey[];
  activeTab: AdminTabKey;
  onSelectTab: (tab: AdminTabKey) => void;
  onSignOut: () => void;
}

const TAB_ICONS: Record<AdminTabKey, LucideIcon> = {
  overview: LayoutDashboard,
  offline: MessageSquareText,
  cms: PanelsTopLeft,
  gallery: Images,
  reviews: Star,
  faqs: CircleHelp,
  questions: MessagesSquare,
  catalog: Mountain,
  batches: CalendarCheck,
  bookings: Ticket,
  promos: TicketPercent,
  waitlist: Hourglass,
  leads: Contact,
  media: CloudUpload,
  audit: ScrollText,
};

function navButtonClass(selected: boolean): string {
  const base =
    'w-full flex items-center gap-2.5 text-left px-3 min-h-[40px] rounded-xl font-label text-label-sm transition-colors';
  return selected
    ? `${base} bg-admin-green-700 text-white shadow-sm`
    : `${base} text-admin-gray-700 hover:bg-admin-gray-200/70 hover:text-admin-gray-900`;
}

function NavLabel({ tab }: { tab: AdminTabKey }) {
  const Icon = TAB_ICONS[tab];
  return (
    <>
      <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.8} aria-hidden />
      <span className="truncate">{ADMIN_TAB_LABELS[tab]}</span>
    </>
  );
}

function Brand({ siteTitle }: { siteTitle?: string | null }) {
  return (
    <div className="flex items-center gap-gutter-sm">
      <div className="w-9 h-9 rounded-full bg-admin-green-700 text-white flex items-center justify-center shrink-0">
        <RawEscapeMark className="w-4 h-4" />
      </div>
      <div className="flex flex-col min-w-0">
        <span className="font-admin-sans text-[17px] font-semibold text-admin-gray-900 leading-tight truncate">
          {siteTitle ?? 'Operations CMS'}
        </span>
        <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-admin-green-500 leading-tight">
          Admin Studio
        </span>
      </div>
    </div>
  );
}

function AccountFooter({ admin, onSignOut }: Pick<AdminSidebarProps, 'admin' | 'onSignOut'>) {
  return (
    <div className="pt-gutter-md border-t border-admin-gray-200 flex flex-col gap-gutter-xs">
      <div className="px-1 flex flex-col gap-0.5 min-w-0">
        <span className="font-label text-label-sm text-admin-gray-900 truncate">{admin.fullName}</span>
        <span className="font-mono text-mono-sm text-admin-green-700 truncate">{admin.role}</span>
      </div>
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
 * Pane 1 of the admin studio: a compact 220px navigation rail, shown from 1280px up.
 * Smaller screens use `AdminNavDrawer` from the frosted top bar instead.
 */
export function AdminSidebar({
  admin,
  siteTitle,
  allowedTabs,
  activeTab,
  onSelectTab,
  onSignOut,
}: AdminSidebarProps) {
  return (
    <aside className="hidden xl:flex xl:flex-col xl:w-[240px] xl:shrink-0 xl:sticky xl:top-0 xl:h-screen xl:overflow-y-auto bg-admin-gray-100 border-r border-admin-gray-200 px-3 py-gutter-md justify-between gap-gutter-md">
      <div className="flex flex-col gap-gutter-lg">
        <Brand siteTitle={siteTitle} />
        <nav aria-label="Admin sections" className="flex flex-col gap-0.5">
          {allowedTabs.map((tab) => (
            <button
              key={tab}
              type="button"
              aria-current={activeTab === tab ? 'page' : undefined}
              onClick={() => onSelectTab(tab)}
              className={navButtonClass(activeTab === tab)}
            >
              <NavLabel tab={tab} />
            </button>
          ))}
        </nav>
      </div>
      <AccountFooter admin={admin} onSignOut={onSignOut} />
    </aside>
  );
}

interface AdminNavDrawerProps extends AdminSidebarProps {
  isOpen: boolean;
  onClose: () => void;
}

/** Slide-over navigation for screens below 1280px; animates transform and opacity only. */
export function AdminNavDrawer({
  isOpen,
  onClose,
  admin,
  siteTitle,
  allowedTabs,
  activeTab,
  onSelectTab,
  onSignOut,
}: AdminNavDrawerProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEscapeKey(isOpen, onClose);

  useEffect(() => {
    if (isOpen) closeRef.current?.focus();
  }, [isOpen]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="xl:hidden fixed inset-0 z-50">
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
            <nav aria-label="Admin sections (menu)" className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-0.5">
              {allowedTabs.map((tab) => (
                <button
                  key={tab}
                  type="button"
                  aria-current={activeTab === tab ? 'page' : undefined}
                  onClick={() => {
                    onSelectTab(tab);
                    onClose();
                  }}
                  className={`${navButtonClass(activeTab === tab)} min-h-[44px]`}
                >
                  <NavLabel tab={tab} />
                </button>
              ))}
            </nav>
            <AccountFooter admin={admin} onSignOut={onSignOut} />
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
