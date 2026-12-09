import { Monitor, Smartphone } from 'lucide-react';
import { useState } from 'react';
import type { AdminSettingsPayload } from '../../types/admin';
import type { HeroContent } from '../../types/landing';
import { HeroSection } from '../landing/HeroSection';
import { LivePreviewFrame } from './LivePreviewFrame';

type Viewport = 'desktop' | 'mobile';

const VIEWPORTS: { key: Viewport; label: string; width: number | '100%'; height: number }[] = [
  { key: 'desktop', label: 'Desktop', width: '100%', height: 560 },
  { key: 'mobile', label: 'Mobile 390px', width: 390, height: 760 },
];

/** Unsaved hero fields as the public `HeroContent`, or null when nothing is filled in yet. */
export function draftHero(draft: AdminSettingsPayload): HeroContent | null {
  if (!draft.heroHeadline?.trim() && !draft.heroImageUrl?.trim()) return null;
  return {
    headline: draft.heroHeadline ?? '',
    subheadline: draft.heroSubheadline ?? '',
    imageUrl: draft.heroImageUrl ?? '',
    imageAlt: draft.heroImageAlt ?? '',
    ctaLabel: draft.heroCtaLabel ?? '',
    ctaHref: draft.heroCtaHref ?? '',
  };
}

/**
 * The real storefront `HeroSection`, fed by the unsaved draft, in a desktop or 390px phone
 * viewport so editors see slides, copy and buttons before publishing.
 */
export function AdminHeroLivePreview({ draft }: { draft: AdminSettingsPayload }) {
  const [viewport, setViewport] = useState<Viewport>('mobile');
  const active = VIEWPORTS.find((option) => option.key === viewport) ?? VIEWPORTS[0];
  const slides = (draft.heroSlides ?? []).filter((slide) => slide.imageUrl.trim());

  return (
    <section
      aria-label="Hero live preview"
      data-testid="hero-live-preview"
      className="flex flex-col gap-gutter-sm pt-gutter-md border-t border-outline-variant"
    >
      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <h3 className="font-label text-label-lg text-on-surface">Live preview (unsaved)</h3>
        <div role="group" aria-label="Preview viewport" className="inline-flex rounded-full border border-outline-variant p-0.5">
          {VIEWPORTS.map((option) => (
            <button
              key={option.key}
              type="button"
              aria-pressed={viewport === option.key}
              onClick={() => setViewport(option.key)}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 font-label text-label-sm transition-colors ${
                viewport === option.key ? 'bg-primary text-on-primary' : 'text-on-surface hover:bg-surface-container'
              }`}
            >
              {option.key === 'desktop' ? (
                <Monitor className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Smartphone className="h-4 w-4" aria-hidden="true" />
              )}
              {option.label}
            </button>
          ))}
        </div>
      </div>
      <LivePreviewFrame title={`Hero preview, ${active.label}`} width={active.width} height={active.height}>
        <div className="px-page-margin md:px-gutter-xl py-gutter-md">
          <HeroSection
            hero={draftHero(draft)}
            heroSlides={slides}
            heroAutoplayMs={draft.heroAutoplayMs ?? 0}
            categories={[]}
            activeCategory="all"
            isLoading={false}
            showCategoryPills={false}
            onSelectCategory={() => undefined}
          />
        </div>
      </LivePreviewFrame>
    </section>
  );
}
