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
      <ul className="flex flex-wrap gap-gutter-sm">
        {items.map((badge) => (
          <li
            key={badge}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded-full bg-primary-container/30 border border-outline-variant font-label text-label-md text-on-surface"
          >
            <CheckCircleIcon className="w-4 h-4 text-primary shrink-0" />
            <span>{badge}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
