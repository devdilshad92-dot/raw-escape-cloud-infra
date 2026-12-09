import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { CategoryFilter, PublicServiceStatus, SiteSettings } from '../../types/landing';
import { CloseIcon, MenuIcon, RawEscapeMark, WhatsAppIcon } from '../common/Icons';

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
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const drawerId = useId();

  useEffect(() => {
    if (!isMobileMenuOpen) return undefined;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsMobileMenuOpen(false);
      }
    };

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsMobileMenuOpen(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
    };
  }, [isMobileMenuOpen]);

  const closeMenu = () => setIsMobileMenuOpen(false);

  return (
    <div
      ref={containerRef}
      className="sticky top-2 md:top-3 z-40 px-3 sm:px-page-margin md:px-gutter-xl pt-2 md:pt-gutter-md"
    >
      <header className="max-w-6xl mx-auto py-2 px-3.5 md:px-gutter-lg md:py-gutter-md flex items-center justify-between gap-2 sm:gap-gutter-lg rounded-xl bg-surface/85 backdrop-blur-md border border-outline-variant shadow-sm">
        <Link to="/" onClick={closeMenu} className="min-w-0 flex items-center gap-2.5 sm:gap-gutter-sm">
          <div className="w-8 h-8 md:w-9 md:h-9 rounded-md bg-[#1A3B32] text-[#CAEAD5] flex items-center justify-center shrink-0 overflow-hidden">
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
          <div className="min-w-0 flex flex-col">
            <span className="truncate font-headline text-title-sm md:text-title-md text-on-surface leading-tight">
              {siteSettings?.siteTitle ?? 'Expedition Booking'}
            </span>
            {siteSettings?.tagline ? (
              <span className="truncate font-body text-label-sm text-on-surface-variant leading-tight">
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

        <div className="flex items-center gap-gutter-sm shrink-0">
          <Link
            to="/destinations"
            className="hidden md:inline-flex items-center justify-center px-gutter-lg py-gutter-sm rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-secondary transition-colors duration-state-change ease-state-change"
          >
            Explore Treks
          </Link>
          <button
            type="button"
            aria-label="Toggle navigation menu"
            aria-expanded={isMobileMenuOpen}
            aria-controls={drawerId}
            onClick={() => setIsMobileMenuOpen((open) => !open)}
            className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-full bg-surface-container-low text-on-surface hover:bg-surface-container transition-colors duration-state-change ease-state-change"
          >
            {isMobileMenuOpen ? <CloseIcon className="w-5 h-5" /> : <MenuIcon className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {isMobileMenuOpen && (
        <nav
          id={drawerId}
          aria-label="Mobile navigation"
          data-testid="mobile-nav-drawer"
          className="md:hidden max-w-6xl mx-auto mt-2 p-3.5 rounded-xl bg-surface border border-outline-variant shadow-lg z-50 flex flex-col gap-2 max-h-[calc(100dvh-5rem)] overflow-y-auto"
        >
          <Link
            to="/destinations"
            onClick={closeMenu}
            className="min-h-[44px] px-3 rounded-lg flex items-center font-label text-label-lg text-on-surface hover:bg-surface-container-low"
          >
            Destinations
          </Link>

          {onSelectCategory &&
            navCategories.map((category) => (
              <a
                key={category.id}
                href="#upcoming-treks-heading"
                onClick={() => {
                  onSelectCategory(category.slug);
                  closeMenu();
                }}
                className="min-h-[44px] px-3 rounded-lg flex items-center font-label text-label-lg text-on-surface-variant hover:bg-surface-container-low"
              >
                {category.label}
              </a>
            ))}

          <button
            type="button"
            onClick={() => {
              closeMenu();
              onOpenStatusDrawer();
            }}
            className="min-h-[44px] px-3 rounded-lg flex items-center gap-2 text-left font-mono text-mono-sm text-on-surface-variant hover:bg-surface-container-low"
          >
            <span
              className={`w-2 h-2 rounded-full ${STATUS_DOT_COLOR[serviceStatus.state]}`}
              aria-hidden="true"
            />
            <span>Service Status</span>
          </button>

          <div className="pt-2 border-t border-outline-variant flex flex-col gap-2">
            <Link
              to="/destinations"
              onClick={closeMenu}
              className="min-h-[44px] w-full px-4 rounded-md bg-primary text-on-primary font-label text-label-lg inline-flex items-center justify-center"
            >
              Explore Treks
            </Link>
            {siteSettings?.whatsappUrl && (
              <a
                href={siteSettings.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={closeMenu}
                className="min-h-[44px] w-full px-4 rounded-md bg-success text-on-success font-label text-label-lg inline-flex items-center justify-center gap-2"
              >
                <WhatsAppIcon className="w-4 h-4 shrink-0" />
                <span>Chat on WhatsApp</span>
              </a>
            )}
          </div>
        </nav>
      )}
    </div>
  );
}
