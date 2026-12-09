import { Link } from 'react-router-dom';
import type { AdminProfile } from '../../types/admin';
import type { AdminTabKey } from '../../utils/adminRoles';
import { RawEscapeMark } from '../common/Icons';

interface AdminSidebarProps {
  admin: AdminProfile;
  siteTitle?: string | null;
  allowedTabs: AdminTabKey[];
  activeTab: AdminTabKey;
  onSelectTab: (tab: AdminTabKey) => void;
  onSignOut: () => void;
}

const TAB_LABELS: Record<AdminTabKey, string> = {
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

/**
 * Role-filtered desktop sidebar and mobile tab bar for `/admin/dashboard`.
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
    <>
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 min-h-screen bg-surface-container-low border-r border-outline-variant p-gutter-lg justify-between">
        <div className="flex flex-col gap-gutter-xl">
          <div className="flex items-center gap-gutter-sm px-gutter-xs">
            <div className="w-9 h-9 rounded-md bg-primary text-on-primary flex items-center justify-center shrink-0">
              <RawEscapeMark className="w-5 h-5" />
            </div>
            <div className="flex flex-col">
              <span className="font-headline text-title-md text-on-surface leading-tight">
                {siteTitle ?? 'Operations CMS'}
              </span>
              <span className="font-mono text-mono-sm text-secondary leading-tight">
                Admin Console
              </span>
            </div>
          </div>

          <nav aria-label="Admin sections" className="flex flex-col gap-gutter-xs">
            {allowedTabs.map((tab) => {
              const isSelected = activeTab === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  aria-current={isSelected ? 'page' : undefined}
                  onClick={() => onSelectTab(tab)}
                  className={
                    isSelected
                      ? 'w-full text-left px-gutter-md min-h-[44px] rounded-md bg-primary text-on-primary font-label text-label-lg transition-colors'
                      : 'w-full text-left px-gutter-md min-h-[44px] rounded-md text-on-surface-variant hover:bg-surface-container font-label text-label-lg transition-colors'
                  }
                >
                  {TAB_LABELS[tab]}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="pt-gutter-md border-t border-outline-variant flex flex-col gap-gutter-sm">
          <div className="px-gutter-xs flex flex-col gap-0.5">
            <span className="font-label text-label-md text-on-surface">{admin.fullName}</span>
            <span className="font-mono text-mono-sm text-secondary">{admin.role}</span>
          </div>

          <Link
            to="/"
            className="flex items-center justify-center min-h-[40px] px-gutter-md rounded-md bg-surface border border-outline-variant text-on-surface hover:bg-surface-container font-label text-label-sm transition-colors"
          >
            View Live Storefront
          </Link>

          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[40px] px-gutter-md rounded-md border border-outline bg-surface text-on-surface hover:bg-surface-container font-label text-label-sm transition-colors"
          >
            Sign Out
          </button>
        </div>
      </aside>

      <div className="sm:hidden px-3.5 py-2.5 bg-surface-container-low border-b border-outline-variant">
        <label className="flex flex-col gap-1">
          <span className="sr-only">Select admin section</span>
          <select
            aria-label="Select admin section"
            value={activeTab}
            onChange={(e) => onSelectTab(e.target.value as AdminTabKey)}
            className="min-h-[44px] w-full rounded-md border border-outline bg-surface px-3 font-label text-label-md text-on-surface"
          >
            {allowedTabs.map((tab) => (
              <option key={tab} value={tab}>
                {TAB_LABELS[tab]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <nav
        aria-label="Mobile admin navigation"
        className="hidden sm:flex lg:hidden items-center gap-2 overflow-x-auto whitespace-nowrap py-2.5 px-3 bg-surface-container-low border-b border-outline-variant"
      >
        {allowedTabs.map((tab) => {
          const isSelected = activeTab === tab;
          return (
            <button
              key={tab}
              type="button"
              aria-current={isSelected ? 'page' : undefined}
              onClick={() => onSelectTab(tab)}
              className={
                isSelected
                  ? 'h-auto shrink-0 px-3 py-2 rounded-full bg-primary text-on-primary font-label text-label-sm whitespace-nowrap'
                  : 'h-auto shrink-0 px-3 py-2 rounded-full bg-surface border border-outline-variant text-on-surface font-label text-label-sm whitespace-nowrap'
              }
            >
              {TAB_LABELS[tab]}
            </button>
          );
        })}
      </nav>
    </>
  );
}

