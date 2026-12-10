interface TopPickBadgeProps {
  /** CMS label, e.g. "Top Pick" or "Editor's Choice". */
  label: string;
  /** `onDark` for badges sitting on obsidian or selected (primary) surfaces. */
  tone?: 'onLight' | 'onDark';
  className?: string;
}

/**
 * Champagne-gold ribbon marking the recommended brochure edition. Champagne `#B8894A` is a
 * hairline/fill colour only, so the text uses `champagne-ink` on light surfaces (WCAG AA).
 */
export function TopPickBadge({ label, tone = 'onLight', className = '' }: TopPickBadgeProps) {
  const palette =
    tone === 'onDark'
      ? 'border-champagne/70 bg-champagne/15 text-on-primary'
      : 'border-champagne/70 bg-surface text-champagne-ink';
  return (
    <span
      data-testid="top-pick-badge"
      className={`inline-flex items-center gap-1 shrink-0 rounded-full border px-2 py-0.5 font-label text-[10px] leading-4 font-semibold uppercase tracking-[0.16em] ${palette} ${className}`.trim()}
    >
      <span aria-hidden="true">★</span>
      {label}
    </span>
  );
}
