import { CheckCircleIcon } from './Icons';

interface TrustBadgesProps {
  /** CMS-managed labels from site settings, in display order. */
  badges: string[] | null | undefined;
  className?: string;
}

/**
 * Compact strip of CMS-managed trust labels. Renders nothing when none are configured.
 */
export function TrustBadges({ badges, className = '' }: TrustBadgesProps) {
  const items = (badges ?? []).filter((badge) => badge.trim().length > 0);
  if (items.length === 0) return null;

  return (
    <section aria-label="Why travel with us" className={className}>
      <ul className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 sm:gap-gutter-sm">
        {items.map((badge) => (
          <li
            key={badge}
            className="inline-flex items-center gap-1.5 sm:gap-gutter-xs px-3 sm:px-gutter-md py-1.5 sm:py-gutter-xs rounded-full bg-primary-container/30 border border-outline-variant font-label text-xs sm:text-label-md text-on-surface"
          >
            <CheckCircleIcon className="w-4 h-4 text-primary shrink-0" />
            <span>{badge}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
