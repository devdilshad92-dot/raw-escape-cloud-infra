import { Link } from 'react-router-dom';
import type { CategoryFilter, PublicServiceStatus, SiteSettings } from '../../types/landing';
import { MenuIcon, RawEscapeMark } from '../common/Icons';

interface NavbarProps {
  siteSettings: SiteSettings | null;
  categories?: CategoryFilter[];
  serviceStatus: PublicServiceStatus;
  onSelectCategory?: (slug: string) => void;
  onOpenStatusDrawer: () => void;
}

const STATUS_DOT_COLOR: Record<PublicServiceStatus['state'], string> = {
  checking: 'bg-outline',
  operational: 'bg-success',
  degraded: 'bg-warning',
  unavailable: 'bg-error',
};

/**
 * Sticky glassmorphism navigation bar shared across public discovery views.
 */
export function Navbar({
  siteSettings,
  categories = [],
  serviceStatus,
  onSelectCategory,
  onOpenStatusDrawer,
}: NavbarProps) {
  const navCategories = categories.slice(0, 2);

  return (
    <div className="sticky top-3 z-40 px-page-margin md:px-gutter-xl pt-gutter-md">
      <header className="max-w-6xl mx-auto px-gutter-lg py-gutter-md flex items-center justify-between gap-gutter-lg rounded-xl bg-surface/80 backdrop-blur-md border border-outline-variant shadow-sm">
        <Link to="/" className="flex items-center gap-gutter-sm shrink-0">
          <div className="w-9 h-9 rounded-md bg-[#1A3B32] text-[#CAEAD5] flex items-center justify-center shrink-0 overflow-hidden">
            {siteSettings?.logoUrl ? (
              <img
                src={siteSettings.logoUrl}
                alt={`${siteSettings.siteTitle} logo`}
                className="w-full h-full object-cover"
              />
            ) : (
              <RawEscapeMark className="w-5 h-5" />
            )}
          </div>
          <div className="flex flex-col">
            <span className="font-headline text-title-md text-on-surface leading-tight">
              {siteSettings?.siteTitle ?? 'Expedition Booking'}
            </span>
            {siteSettings?.tagline ? (
              <span className="font-body text-label-sm text-on-surface-variant leading-tight">
                {siteSettings.tagline}
              </span>
            ) : null}
          </div>
        </Link>

        <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-gutter-xl">
          <Link
            to="/destinations"
            className="font-label text-label-lg text-on-surface hover:text-secondary transition-colors duration-state-change ease-state-change"
          >
            Destinations
          </Link>
          {onSelectCategory
            ? navCategories.map((category) => (
                <a
                  key={category.id}
                  href="#upcoming-treks-heading"
                  onClick={() => onSelectCategory(category.slug)}
                  className="font-label text-label-lg text-on-surface-variant hover:text-primary transition-colors duration-state-change ease-state-change"
                >
                  {category.label}
                </a>
              ))
            : null}
          <button
            type="button"
            onClick={onOpenStatusDrawer}
            className="inline-flex items-center gap-gutter-xs font-mono text-mono-sm text-on-surface-variant hover:text-primary transition-colors duration-state-change ease-state-change"
          >
            <span
              className={`w-2 h-2 rounded-full ${STATUS_DOT_COLOR[serviceStatus.state]}`}
              aria-hidden="true"
            />
            <span>Service Status</span>
          </button>
        </nav>

        <div className="flex items-center gap-gutter-sm">
          <Link
            to="/destinations"
            className="hidden md:inline-flex items-center justify-center px-gutter-lg py-gutter-sm rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-secondary transition-colors duration-state-change ease-state-change"
          >
            Explore Treks
          </Link>
          <button
            type="button"
            aria-label="Open service status menu"
            onClick={onOpenStatusDrawer}
            className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-full bg-surface-container-low text-on-surface hover:bg-surface-container transition-colors duration-state-change ease-state-change"
          >
            <MenuIcon className="w-5 h-5" />
          </button>
        </div>
      </header>
    </div>
  );
}
