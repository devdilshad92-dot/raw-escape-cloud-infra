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

/** Miniature CSS cover (paper, ink band and accent rule) shared by edition pickers and cards. */
export function BrochureCoverSwatch({
  swatch,
  selected = false,
  className = '',
}: {
  swatch: [string, string, string];
  selected?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={`relative w-full h-16 rounded-xl border border-stone-200/80 overflow-hidden flex flex-col ${className}`.trim()}
      style={{ background: swatch[0] }}
    >
      <span className="h-[55%]" style={{ background: swatch[1] }} />
      <span className="mx-1.5 mt-1.5 h-[3px] w-8 rounded-full" style={{ background: swatch[2] }} />
      <span className="mx-1.5 mt-1 h-[2px] w-12 rounded-full opacity-40" style={{ background: swatch[1] }} />
      {selected && (
        <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-[#1E4635] text-white text-[10px] leading-4 text-center">
          ✓
        </span>
      )}
    </span>
  );
}

/**
 * Visual swatch picker. Each card is a miniature cover (paper, ink band and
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
              className={`studio-raw relative flex flex-col items-center rounded-2xl p-4 border bg-white text-center cursor-pointer transition-all focus-within:ring-2 focus-within:ring-[#1E4635] ${
                selected
                  ? 'border-[#1E4635] ring-1 ring-[#1E4635]/40 shadow-sm'
                  : isFeatured
                    ? 'border-[#C5A059] hover:border-[#1E4635]/60'
                    : 'border-stone-200/85 hover:border-stone-300'
              }`}
            >
              <input
                type="radio"
                name={name}
                value={option.key}
                checked={selected}
                onChange={() => onChange(option.key)}
                className="sr-only"
              />
              <BrochureCoverSwatch swatch={option.swatch} selected={selected} />
              <span className="text-xs font-semibold text-[#0B1F17] mt-2.5 text-center leading-tight">
                {option.label}
              </span>
              {isFeatured && <TopPickBadge label={label} className="mt-1.5" />}
              {!compact && (
                <span className="mt-1 font-body text-[11px] leading-4 text-stone-500 text-center">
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
