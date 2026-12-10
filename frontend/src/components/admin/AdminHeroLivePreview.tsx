import { useState } from 'react';
import type { AdminSettingsPayload } from '../../types/admin';
import type { AnnouncementBanner, HeroContent } from '../../types/landing';
import { LANDING_SECTION_LABELS, orderedVisibleSections } from '../../utils/landingPreview';
import { AnnouncementBar } from '../landing/AnnouncementBar';
import { HeroSection } from '../landing/HeroSection';
import { AdminPreviewDevice, type PreviewViewport } from './AdminPreviewDevice';
import { LivePreviewFrame } from './LivePreviewFrame';

/** Unsaved hero fields as the public `HeroContent`, or null when nothing is filled in yet. */
function draftHero(draft: AdminSettingsPayload): HeroContent | null {
  if (!draft.heroHeadline?.trim() && !draft.heroImageUrl?.trim()) return null;
  return {
    headline: draft.heroHeadline ?? '',
    subheadline: draft.heroSubheadline ?? '',
    imageUrl: draft.heroImageUrl?.trim() ?? '',
    imageAlt: draft.heroImageAlt ?? '',
    ctaLabel: draft.heroCtaLabel ?? '',
    ctaHref: draft.heroCtaHref ?? '',
  };
}

/** Unsaved announcement strip, mirroring the public `AnnouncementBanner`. */
function draftAnnouncement(draft: AdminSettingsPayload): AnnouncementBanner | null {
  const message = draft.announcementMessage?.trim();
  if (!draft.announcementVisible || !message) return null;
  return {
    id: 'preview',
    message,
    ctaLabel: draft.announcementCtaLabel?.trim() ?? '',
    ctaHref: draft.announcementCtaHref?.trim() ?? '',
    isVisible: true,
  };
}

function SectionPlaceholder({ label }: { label: string }) {
  return (
    <div
      data-testid="preview-section"
      className="rounded-xl border border-dashed border-outline-variant bg-surface-container-low px-gutter-md py-gutter-lg flex flex-col gap-gutter-xs"
    >
      <span className="font-label text-[11px] uppercase font-semibold tracking-[0.14em] text-[#1E4635]">{label}</span>
      <span className="h-2.5 w-3/4 rounded-full bg-surface-container" />
      <span className="h-2.5 w-1/2 rounded-full bg-surface-container" />
    </div>
  );
}

/**
 * The real storefront announcement bar and `HeroSection`, fed by the unsaved draft, followed by
 * the homepage blocks in their draft order. Runs in a 390×844 phone (default) or desktop frame
 * and follows the draft motion preset.
 */
export function AdminHeroLivePreview({
  draft,
  className = '',
}: {
  draft: AdminSettingsPayload;
  className?: string;
}) {
  const [viewport, setViewport] = useState<PreviewViewport>('mobile');
  // Slides without an image cannot render yet; trim so pasted URLs with spaces still load.
  const slides = (draft.heroSlides ?? [])
    .map((slide) => ({ ...slide, imageUrl: slide.imageUrl.trim() }))
    .filter((slide) => slide.imageUrl);
  const sections = orderedVisibleSections(draft);
  const label = viewport === 'mobile' ? 'Mobile 390px' : 'Desktop';

  return (
    <div data-testid="hero-live-preview" className={`flex flex-col min-h-0 ${className}`.trim()}>
      <AdminPreviewDevice
        heading="Live preview (unsaved)"
        viewport={viewport}
        onViewportChange={setViewport}
        className="flex-1"
      >
        {(screen) => (
          <LivePreviewFrame
            // A new frame per viewport so the iframe's own media queries start fresh.
            key={viewport}
            title={`Hero preview, ${label}`}
            width={screen.width}
            height={screen.height}
            motionPreset={draft.animationPreset ?? 'CINEMATIC'}
          >
            <AnnouncementBar announcement={draftAnnouncement(draft)} />
            <div className="px-page-margin md:px-gutter-xl py-gutter-md flex flex-col gap-gutter-lg">
              {sections.length === 0 && (
                <p className="font-body text-body-md text-on-surface-variant">
                  Every homepage section is hidden.
                </p>
              )}
              {sections.map((section) =>
                section.key === 'hero' ? (
                  <HeroSection
                    key="hero"
                    hero={draftHero(draft)}
                    heroSlides={slides}
                    heroAutoplayMs={draft.heroAutoplayMs ?? 0}
                    categories={[]}
                    activeCategory="all"
                    isLoading={false}
                    showCategoryPills={false}
                    onSelectCategory={() => undefined}
                  />
                ) : (
                  <SectionPlaceholder key={section.key} label={LANDING_SECTION_LABELS[section.key] ?? section.key} />
                ),
              )}
            </div>
          </LivePreviewFrame>
        )}
      </AdminPreviewDevice>
    </div>
  );
}
