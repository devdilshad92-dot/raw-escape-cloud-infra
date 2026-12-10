import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { SURFACE_ENTER_TRANSITION, SURFACE_EXIT_TRANSITION } from '../../styles/motion';
import type { AdminProfile } from '../../types/admin';
import type { AdminTabKey } from '../../utils/adminRoles';
import { CloseIcon, RawEscapeMark } from '../common/Icons';

interface AdminSidebarProps {
  admin: AdminProfile;
  siteTitle?: string | null;
  allowedTabs: AdminTabKey[];
  activeTab: AdminTabKey;
  onSelectTab: (tab: AdminTabKey) => void;
  onSignOut: () => void;
}

export const ADMIN_TAB_LABELS: Record<AdminTabKey, string> = {
  overview: 'Overview & Health',
  cms: 'Site & Hero CMS',
  gallery: 'Social Gallery',
  reviews: 'Traveller Reviews',
  faqs: 'FAQs',
  questions: 'Expedition Q&A',
  catalog: 'Categories & Trips',
  batches: 'Batches & Capacity',
  bookings: 'Bookings & Refunds',
  promos: 'Promo Codes',
  waitlist: 'Waitlist',
  leads: 'Leads & Enquiries',
  media: 'S3 Media Upload',
  audit: 'Audit Logs',
};

function navButtonClass(selected: boolean): string {
  return selected
    ? 'w-full text-left px-3 min-h-[40px] rounded-md bg-primary text-on-primary font-label text-label-sm transition-colors'
    : 'w-full text-left px-3 min-h-[40px] rounded-md text-on-surface-variant hover:bg-surface-container hover:text-on-surface font-label text-label-sm transition-colors';
}

function Brand({ siteTitle }: { siteTitle?: string | null }) {
  return (
    <div className="flex items-center gap-gutter-sm">
      <div className="w-8 h-8 rounded-md bg-primary text-on-primary flex items-center justify-center shrink-0">
        <RawEscapeMark className="w-4 h-4" />
      </div>
      <div className="flex flex-col min-w-0">
        <span className="font-headline text-title-sm text-on-surface leading-tight truncate">
          {siteTitle ?? 'Operations CMS'}
        </span>
        <span className="font-label text-[10px] uppercase tracking-[0.2em] text-champagne-ink leading-tight">
          Admin Studio
        </span>
      </div>
    </div>
  );
}

function AccountFooter({ admin, onSignOut }: Pick<AdminSidebarProps, 'admin' | 'onSignOut'>) {
  return (
    <div className="pt-gutter-md border-t border-outline-variant flex flex-col gap-gutter-xs">
      <div className="px-1 flex flex-col gap-0.5 min-w-0">
        <span className="font-label text-label-sm text-on-surface truncate">{admin.fullName}</span>
        <span className="font-mono text-mono-sm text-secondary truncate">{admin.role}</span>
      </div>
      <Link
        to="/"
        className="flex items-center justify-center min-h-[40px] px-3 rounded-md bg-surface border border-outline-variant text-on-surface hover:bg-surface-container font-label text-label-sm transition-colors"
      >
        View Live Storefront
      </Link>
      <button
        type="button"
        onClick={onSignOut}
        className="min-h-[40px] px-3 rounded-md border border-outline bg-surface text-on-surface hover:bg-surface-container font-label text-label-sm transition-colors"
      >
        Sign Out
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
    <aside className="hidden xl:flex xl:flex-col xl:w-[220px] xl:shrink-0 xl:sticky xl:top-0 xl:h-screen xl:overflow-y-auto bg-surface-container-low border-r border-outline-variant px-3 py-gutter-md justify-between gap-gutter-md">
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
              {ADMIN_TAB_LABELS[tab]}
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
            className="absolute inset-0 bg-primary/40 backdrop-blur-sm"
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Admin navigation"
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={SURFACE_ENTER_TRANSITION}
            className="absolute inset-y-0 left-0 w-[min(20rem,86vw)] bg-surface/95 backdrop-blur-md border-r border-outline-variant shadow-xl flex flex-col gap-gutter-md px-3 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]"
          >
            <div className="flex items-center justify-between gap-gutter-sm">
              <Brand siteTitle={siteTitle} />
              <button
                ref={closeRef}
                type="button"
                aria-label="Close admin navigation"
                onClick={onClose}
                className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-surface-container-low hover:bg-surface-container"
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
                  {ADMIN_TAB_LABELS[tab]}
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
