import { useEffect, useId, useRef, useState } from 'react';
import { Heart } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import type { CategoryFilter, PublicServiceStatus, SiteSettings } from '../../types/landing';
import { resolveNavLinks, type ResolvedNavLink } from '../../utils/navigation';
import { useSyncMotionPreset } from '../../hooks/useMotionPreset';
import { CloseIcon, MenuIcon, RawEscapeMark, WhatsAppIcon } from '../common/Icons';

interface NavbarProps {
  siteSettings: SiteSettings | null;
  categories?: CategoryFilter[];
  serviceStatus?: PublicServiceStatus;
  onSelectCategory?: (slug: string) => void;
  onOpenStatusDrawer?: () => void;
  /** The homepage links its sections as same-page anchors; other pages use `/#…`. */
  isHomepage?: boolean;
  /** Optional saved-trips drawer trigger and count. */
  savedCount?: number;
  onOpenSavedDrawer?: () => void;
}

const DESKTOP_LINK_CLASS =
  'font-label text-label-lg text-on-surface hover:text-secondary transition-colors duration-state-change ease-state-change';

/** Renders a CMS menu link: same-page anchors as `<a>`, routes through the router. */
function MenuLink({
  link,
  className,
  onClick,
}: {
  link: ResolvedNavLink;
  className: string;
  onClick?: () => void;
}) {
  return link.isAnchor ? (
    <a href={link.href} onClick={onClick} className={className}>
      {link.label}
    </a>
  ) : (
    <Link to={link.href} onClick={onClick} className={className}>
      {link.label}
    </Link>
  );
}

const CATEGORY_CHIP_CLASS =
  'inline-flex items-center min-h-[40px] px-gutter-md rounded-full border border-outline-variant font-label text-label-md text-on-surface hover:bg-surface-container';

const MENU_LINK_CLASS =
  'flex items-center min-h-[44px] px-gutter-md rounded-md font-label text-label-lg text-on-surface hover:bg-surface-container focus-visible:bg-surface-container';

/**
 * Sticky glassmorphism navigation bar shared across public discovery views.
 */
export function Navbar({
  siteSettings,
  categories = [],
  onSelectCategory,
  isHomepage = false,
  savedCount = 0,
  onOpenSavedDrawer,
}: NavbarProps) {
  const navCategories = categories.slice(0, 2);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuId = useId();
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const location = useLocation();

  const closeMenu = (returnFocus = false) => {
    setIsMenuOpen(false);
    if (returnFocus) menuButtonRef.current?.focus();
  };

  // Close on navigation (including hash jumps within the page).
  useEffect(() => {
    setIsMenuOpen(false);
  }, [location.pathname, location.search, location.hash]);

  useEffect(() => {
    if (!isMenuOpen) return undefined;
    menuRef.current?.querySelector<HTMLElement>('a, button')?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isMenuOpen]);

  // Every public page renders the Navbar, so it applies the CMS motion preset site-wide.
  useSyncMotionPreset(siteSettings?.animationPreset);
  const navigation = siteSettings?.navigation;
  const linkOptions = { isHomepage, homepageSections: siteSettings?.homepageSections };
  const desktopLinks = resolveNavLinks(navigation, { ...linkOptions, placement: 'desktop' });
  const mobileLinks = resolveNavLinks(navigation, { ...linkOptions, placement: 'mobile' });
  const whatsappCta =
    navigation?.whatsappCta.enabled && siteSettings?.whatsappUrl ? navigation.whatsappCta : null;

  return (
    <div
      // Sticky at top-0 with its own top padding: a non-zero `top` offset would shift the
      // header over the content below it even before scrolling.
      className={`sticky top-0 px-page-margin md:px-gutter-xl pt-gutter-sm md:pt-gutter-md ${
        // Above the sticky action bar, floating WhatsApp button and drawers while open.
        isMenuOpen ? 'z-[60]' : 'z-40'
      }`}
    >
      {isMenuOpen && (
        <div
          data-testid="mobile-menu-backdrop"
          aria-hidden="true"
          onClick={() => closeMenu()}
          className="md:hidden fixed inset-0 bg-on-surface/30"
        />
      )}
      <header className="relative max-w-6xl mx-auto px-3.5 py-2 md:px-gutter-lg md:py-gutter-md flex items-center justify-between gap-gutter-md md:gap-gutter-lg rounded-2xl bg-surface/85 backdrop-blur-md border border-stone-200/60 shadow-glass">
        <Link to="/" className="flex items-center gap-gutter-sm shrink-0">
          <div className="w-9 h-9 rounded-md bg-primary text-primary-container flex items-center justify-center shrink-0 overflow-hidden">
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
          {desktopLinks.map((link) => (
            <MenuLink key={link.key} link={link} className={DESKTOP_LINK_CLASS} />
          ))}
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
          <Link to="/enquire" className={DESKTOP_LINK_CLASS}>
            Enquire
          </Link>
        </nav>

        <div className="flex items-center gap-gutter-sm">
          {onOpenSavedDrawer && (
            <button
              type="button"
              onClick={onOpenSavedDrawer}
              aria-label={`Saved adventures (${savedCount})`}
              className="relative inline-flex h-11 min-w-[44px] items-center justify-center gap-1 px-2.5 rounded-full bg-surface-container-low text-on-surface border border-outline-variant/60 hover:bg-surface-container transition-colors"
            >
              <Heart
                className={`h-4 w-4 ${savedCount > 0 ? 'text-accent' : 'text-on-surface-variant'}`}
                fill={savedCount > 0 ? 'currentColor' : 'none'}
                aria-hidden="true"
              />
              {savedCount > 0 && (
                <span className="font-mono text-mono-sm font-semibold tabular-nums">
                  {savedCount}
                </span>
              )}
            </button>
          )}
          {navigation?.desktopCta.enabled && (
            <Link
              to="/destinations"
              className="hidden md:inline-flex items-center justify-center px-gutter-lg py-gutter-sm rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-secondary transition-colors duration-state-change ease-state-change"
            >
              {navigation.desktopCta.label}
            </Link>
          )}
          <button
            ref={menuButtonRef}
            type="button"
            aria-label={isMenuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={isMenuOpen}
            aria-controls={menuId}
            onClick={() => setIsMenuOpen((open) => !open)}
            className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-full bg-surface-container-low text-on-surface hover:bg-surface-container transition-colors duration-state-change ease-state-change"
          >
            {isMenuOpen ? <CloseIcon className="w-5 h-5" /> : <MenuIcon className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {isMenuOpen && (
        <div
          ref={menuRef}
          id={menuId}
          className="md:hidden relative max-w-6xl mx-auto mt-gutter-sm max-h-[calc(100dvh-7rem)] overflow-y-auto rounded-xl bg-surface border border-outline-variant shadow-xl p-gutter-md flex flex-col gap-gutter-md"
        >
          <nav aria-label="Mobile navigation" className="flex flex-col gap-gutter-xs">
            {mobileLinks.map((link) => (
              <MenuLink
                key={link.key}
                link={link}
                onClick={() => closeMenu()}
                className={MENU_LINK_CLASS}
              />
            ))}
            <Link to="/enquire" onClick={() => closeMenu()} className={MENU_LINK_CLASS}>
              Enquire
            </Link>
          </nav>

          {categories.length > 0 && (
            <div className="flex flex-col gap-gutter-xs border-t border-outline-variant pt-gutter-md">
              <h2 className="px-gutter-md font-label text-label-sm text-on-surface-variant uppercase tracking-wide">
                Browse by category
              </h2>
              <ul aria-label="Trek categories" className="flex flex-wrap gap-gutter-xs px-gutter-xs">
                {categories.map((category) => (
                  <li key={category.id}>
                    {onSelectCategory && isHomepage ? (
                      // Homepage: filter the upcoming batches and jump to them.
                      <a
                        href="#upcoming-batches"
                        onClick={() => {
                          onSelectCategory(category.slug);
                          closeMenu();
                        }}
                        className={CATEGORY_CHIP_CLASS}
                      >
                        {category.label}
                      </a>
                    ) : onSelectCategory ? (
                      <button
                        type="button"
                        onClick={() => {
                          onSelectCategory(category.slug);
                          closeMenu();
                        }}
                        className={CATEGORY_CHIP_CLASS}
                      >
                        {category.label}
                      </button>
                    ) : (
                      <Link
                        to={`/destinations?category=${encodeURIComponent(category.slug)}`}
                        onClick={() => closeMenu()}
                        className={CATEGORY_CHIP_CLASS}
                      >
                        {category.label}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {whatsappCta && siteSettings?.whatsappUrl && (
            <a
              href={siteSettings.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => closeMenu()}
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-gutter-sm rounded-md bg-success text-on-success font-label text-label-lg hover:bg-primary transition-colors duration-state-change ease-state-change"
            >
              <WhatsAppIcon className="w-5 h-5 shrink-0" />
              {whatsappCta.label}
            </a>
          )}
        </div>
      )}
    </div>
  );
}
