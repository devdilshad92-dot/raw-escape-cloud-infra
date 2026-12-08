import type { AnnouncementBanner } from '../../types/landing';

interface AnnouncementBarProps {
  announcement: AnnouncementBanner | null;
}

/**
 * Top CMS-configurable announcement strip for live trek or batch updates.
 */
export function AnnouncementBar({ announcement }: AnnouncementBarProps) {
  if (!announcement || !announcement.isVisible) {
    return null;
  }

  return (
    <div className="bg-primary text-on-primary">
      <div className="max-w-6xl mx-auto px-page-margin md:px-gutter-xl py-gutter-sm flex items-center justify-between gap-gutter-sm">
        <div className="flex items-center gap-gutter-sm min-w-0">
          <span className="w-2 h-2 rounded-full bg-secondary-container shrink-0" aria-hidden="true" />
          <p className="font-mono text-mono-sm text-on-primary tabular-nums truncate">
            {announcement.message}
          </p>
        </div>
        {announcement.ctaLabel && announcement.ctaHref ? (
          <a
            href={announcement.ctaHref}
            className="font-label text-label-sm text-secondary-container underline underline-offset-2 shrink-0 hover:text-on-primary transition-colors duration-state-change ease-state-change"
          >
            {announcement.ctaLabel}
          </a>
        ) : null}
      </div>
    </div>
  );
}

