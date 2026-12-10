import { useId } from 'react';
import {
  BROCHURE_TEMPLATES,
  DEFAULT_FEATURED_BADGE_LABEL,
  type BrochureTemplateKey,
} from '../../types/brochure';
import { TopPickBadge } from '../common/TopPickBadge';

interface BrochureTemplatePickerProps {
  value: BrochureTemplateKey;
  onChange: (key: BrochureTemplateKey) => void;
  /** Template the CMS recommends (`siteSettings.featuredBrochureTemplate`, lower-cased). */
  featured?: BrochureTemplateKey | null;
  badgeLabel?: string | null;
  legend?: string;
  /** Hide descriptions for dense panes. */
  compact?: boolean;
}

/**
 * Ten-template visual swatch picker. Each card is a miniature cover (paper, ink band and
 * accent rule) with the template name; the CMS "Top Pick" edition carries a champagne badge.
 */
export function BrochureTemplatePicker({
  value,
  onChange,
  featured,
  badgeLabel,
  legend = 'Template',
  compact = false,
}: BrochureTemplatePickerProps) {
  const name = useId();
  const label = badgeLabel?.trim() || DEFAULT_FEATURED_BADGE_LABEL;

  return (
    <fieldset className="flex flex-col gap-gutter-xs min-w-0" data-testid="brochure-template-picker">
      <legend className="font-label text-label-lg text-on-surface mb-gutter-xs">{legend}</legend>
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-2 2xl:grid-cols-3 gap-gutter-xs">
        {BROCHURE_TEMPLATES.map((option) => {
          const selected = option.key === value;
          const isFeatured = option.key === featured;
          return (
            <label
              key={option.key}
              className={`relative flex flex-col gap-1.5 p-2 rounded-lg border cursor-pointer transition-colors focus-within:ring-2 focus-within:ring-primary ${
                selected
                  ? 'border-primary bg-surface ring-1 ring-primary/40'
                  : isFeatured
                    ? 'border-champagne/70 bg-surface hover:bg-surface-container-low'
                    : 'border-outline-variant bg-surface hover:bg-surface-container-low'
              }`}
            >
              <input
                type="radio"
                name={name}
                value={option.key}
                checked={selected}
                onChange={() => onChange(option.key)}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
              />
              <span
                aria-hidden="true"
                className="relative h-16 rounded border border-outline-variant overflow-hidden flex flex-col"
                style={{ background: option.swatch[0] }}
              >
                <span className="h-[55%]" style={{ background: option.swatch[1] }} />
                <span className="mx-1.5 mt-1.5 h-[3px] w-8 rounded-full" style={{ background: option.swatch[2] }} />
                <span className="mx-1.5 mt-1 h-[2px] w-12 rounded-full opacity-40" style={{ background: option.swatch[1] }} />
                {selected && (
                  <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-primary text-on-primary text-[10px] leading-4 text-center">
                    ✓
                  </span>
                )}
              </span>
              <span className="flex flex-wrap items-center gap-1 min-w-0">
                <span className="font-label text-label-sm text-on-surface leading-tight">{option.label}</span>
                {isFeatured && <TopPickBadge label={label} />}
              </span>
              {!compact && (
                <span className="font-body text-[12px] leading-4 text-on-surface-variant">
                  {option.description}
                </span>
              )}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
