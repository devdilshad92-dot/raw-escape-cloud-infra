interface VibeBadgesProps {
  badges?: string[] | null;
  /** Accessible list name, e.g. "Kedarkantha Trek highlights". */
  label: string;
  /** Render spans instead of a list, for use inside buttons (phrasing content only). */
  inline?: boolean;
  className?: string;
}

const PILL =
  'rounded-full border border-secondary/40 bg-secondary/10 px-gutter-sm py-0.5 font-label text-label-sm text-on-surface';

/** CMS-managed "vibe" tags (e.g. "Sunrise Summit") shown as small pills. */
export function VibeBadges({ badges, label, inline = false, className = '' }: VibeBadgesProps) {
  if (!badges || badges.length === 0) return null;
  if (inline) {
    return (
      <span className={`flex flex-wrap gap-gutter-xs ${className}`}>
        {badges.map((badge) => (
          <span key={badge} className={PILL}>
            {badge}
          </span>
        ))}
      </span>
    );
  }
  return (
    <ul aria-label={label} className={`flex flex-wrap gap-gutter-xs ${className}`}>
      {badges.map((badge) => (
        <li key={badge} className={PILL}>
          {badge}
        </li>
      ))}
    </ul>
  );
}
