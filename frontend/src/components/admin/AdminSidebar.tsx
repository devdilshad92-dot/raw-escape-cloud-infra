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

      <nav
        aria-label="Mobile admin navigation"
        className="lg:hidden px-page-margin py-gutter-sm bg-surface-container-low border-b border-outline-variant flex flex-wrap gap-gutter-xs"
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
                  ? 'px-gutter-md py-gutter-xs rounded-full bg-primary text-on-primary font-label text-label-sm'
                  : 'px-gutter-md py-gutter-xs rounded-full bg-surface border border-outline-variant text-on-surface font-label text-label-sm'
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

