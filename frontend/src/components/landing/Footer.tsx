import { Link } from 'react-router-dom';
import type { PublicServiceStatus, SiteSettings } from '../../types/landing';
import { SocialPlatformIcon } from '../common/Icons';

interface FooterProps {
  siteSettings: SiteSettings | null;
  serviceStatus: PublicServiceStatus;
  onOpenStatusDrawer: () => void;
  /** Leave room on phones for the floating WhatsApp button so it never covers footer links. */
  clearFloatingButton?: boolean;
}

const STATUS_BADGE_LABELS: Record<PublicServiceStatus['state'], string> = {
  checking: 'Checking service status...',
  operational: 'Service Status: Operational',
  degraded: 'Service Status: Degraded',
  unavailable: 'Service Status: Unavailable',
};

const STATUS_DOT_CLASSES: Record<PublicServiceStatus['state'], string> = {
  checking: 'bg-outline',
  operational: 'bg-success',
  degraded: 'bg-warning',
  unavailable: 'bg-error',
};

/**
 * Footer displaying CMS-managed brand details, social links, and public service availability.
 */
export function Footer({
  siteSettings,
  serviceStatus,
  onOpenStatusDrawer,
  clearFloatingButton = false,
}: FooterProps) {
  return (
    <footer className="border-t border-outline-variant bg-surface">
      <div
        data-testid="footer-content"
        className={`max-w-6xl mx-auto px-page-margin md:px-gutter-xl pt-gutter-xl ${
          clearFloatingButton ? 'pb-24 md:pb-gutter-xl' : 'pb-gutter-xl'
        } flex flex-col md:flex-row items-center justify-between gap-gutter-md`}
      >
        <p className="font-body text-label-sm text-on-surface-variant text-center md:text-left">
          {siteSettings?.footerSummary ?? 'Expedition Booking Platform'}
        </p>

        {siteSettings && siteSettings.socialLinks.length > 0 ? (
          <div className="flex items-center gap-gutter-md">
            {siteSettings.socialLinks.map((link) => (
              <a
                key={link.id}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={link.label}
                className="inline-flex items-center gap-gutter-xs font-label text-label-sm text-on-surface-variant hover:text-primary transition-colors duration-state-change ease-state-change"
              >
                <SocialPlatformIcon platform={link.platform} className="w-4 h-4" />
                <span>{link.label}</span>
              </a>
            ))}
          </div>
        ) : null}

        <Link
          to="/my-trips"
          className="inline-flex min-h-[44px] items-center px-gutter-sm font-label text-label-sm font-semibold text-primary underline-offset-4 hover:underline"
        >
          My trips
        </Link>

        <button
          type="button"
          onClick={onOpenStatusDrawer}
          className="inline-flex items-center gap-gutter-sm px-gutter-md py-gutter-sm rounded-full bg-surface-container-low border border-outline-variant text-on-surface-variant font-mono text-mono-sm hover:bg-surface-container hover:border-secondary/60 active:scale-95 transition-[background-color,border-color,transform] duration-state-change ease-state-change"
        >
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${STATUS_DOT_CLASSES[serviceStatus.state]}`}
            aria-hidden="true"
          />
          <span>{STATUS_BADGE_LABELS[serviceStatus.state]}</span>
        </button>
      </div>
    </footer>
  );
}

