import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { TrustBadges } from '../components/common/TrustBadges';
import { RidgeDivider } from '../components/common/RidgeDivider';
import { AnnouncementBar } from '../components/landing/AnnouncementBar';
import { ClosingBanner } from '../components/landing/ClosingBanner';
import { EditorialSpotlight } from '../components/landing/EditorialSpotlight';
import { Footer } from '../components/landing/Footer';
import { HeroSection } from '../components/landing/HeroSection';
import { Navbar } from '../components/landing/Navbar';
import { QuickReserveModal } from '../components/landing/QuickReserveModal';
import { BeginnerGuideSection } from '../components/landing/BeginnerGuideSection';
import { FaqAccordion } from '../components/landing/FaqAccordion';
import { ReviewsSection } from '../components/landing/ReviewsSection';
import { SavedTripsDrawer } from '../components/landing/SavedTripsDrawer';
import { ServiceStatusDrawer } from '../components/landing/ServiceStatusDrawer';
import { SocialGallerySection } from '../components/landing/SocialGallerySection';
import { UpcomingBatchesSection } from '../components/landing/UpcomingBatchesSection';
import { WhatsAppFloat } from '../components/landing/WhatsAppFloat';
import { ExpeditionPreloader } from '../components/ExpeditionPreloader';
import { useRecentlyViewedTrips } from '../hooks/useRecentlyViewed';
import { useSavedTrips } from '../hooks/useSavedTrips';
import type {
  LandingPageData,
  LandingSectionConfig,
  LandingSectionKey,
  PublicServiceStatus,
  TripBatchCardData,
} from '../types/landing';
import { Seo } from '../components/seo/Seo';
import { LeadCapturePopup } from '../components/leads/LeadCapturePopup';

interface LandingPageProps {
  data: LandingPageData | null;
  isLoading: boolean;
  error: string | null;
  serviceStatus: PublicServiceStatus;
  onRetry: () => void;
  onRefreshStatus: () => void;
}

const DEFAULT_SECTIONS: LandingSectionConfig[] = [
  { key: 'hero', visible: true, order: 1 },
  { key: 'upcoming_batches', visible: true, order: 2 },
  { key: 'social_gallery', visible: true, order: 3 },
  { key: 'reviews', visible: true, order: 4 },
  { key: 'beginner_guide', visible: true, order: 5 },
  { key: 'faqs', visible: true, order: 6 },
];

/**
 * Home / Landing Page (`/`) assembled from modular components and driven by CMS configuration.
 */
export function LandingPage({
  data,
  isLoading,
  error,
  serviceStatus,
  onRetry,
  onRefreshStatus,
}: LandingPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialCategory = searchParams.get('category') || 'all';
  const [activeCategory, setActiveCategoryState] = useState<string>(initialCategory);
  const { hash } = useLocation();
  const { isSaved, toggleSaved, savedSlugs, clearSaved } = useSavedTrips();
  const { recentSlugs, clearRecent } = useRecentlyViewedTrips();
  const [isSavedDrawerOpen, setIsSavedDrawerOpen] = useState(false);

  const setActiveCategory = (slug: string) => {
    setActiveCategoryState(slug);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (slug === 'all') next.delete('category');
        else next.set('category', slug);
        return next;
      },
      { replace: true },
    );
  };

  // Menu links from other pages arrive as /#section; jump there once sections render.
  useEffect(() => {
    if (isLoading || !hash) return;
    document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView?.();
  }, [isLoading, hash]);
  const [isStatusDrawerOpen, setIsStatusDrawerOpen] = useState<boolean>(false);
  const [selectedBatch, setSelectedBatch] = useState<TripBatchCardData | null>(null);

  const categories = data?.categories ?? [];

  const categoryCounts = useMemo(() => {
    const batches = data?.upcomingBatches ?? [];
    const counts: Record<string, number> = { all: batches.length };
    for (const batch of batches) {
      for (const slug of batch.categorySlugs) {
        counts[slug] = (counts[slug] ?? 0) + 1;
      }
    }
    return counts;
  }, [data?.upcomingBatches]);

  const filteredBatches = useMemo(() => {
    const batches = data?.upcomingBatches ?? [];
    if (activeCategory === 'all') {
      return batches;
    }
    return batches.filter((batch) => batch.categorySlugs.includes(activeCategory));
  }, [data?.upcomingBatches, activeCategory]);

  // Map lowercased trip titles -> published slugs for review links & deduplicated batch lookups.
  const { tripBySlug, tripSlugByTitle } = useMemo(() => {
    const bySlug = new Map<string, TripBatchCardData>();
    const slugByTitle: Record<string, string> = {};
    for (const batch of data?.upcomingBatches ?? []) {
      if (!bySlug.has(batch.tripSlug)) bySlug.set(batch.tripSlug, batch);
      if (batch.title) slugByTitle[batch.title.trim().toLowerCase()] = batch.tripSlug;
    }
    return { tripBySlug: bySlug, tripSlugByTitle: slugByTitle };
  }, [data?.upcomingBatches]);

  const savedTripsList = useMemo(
    () =>
      savedSlugs
        .map((slug) => tripBySlug.get(slug))
        .filter((item): item is TripBatchCardData => Boolean(item)),
    [savedSlugs, tripBySlug],
  );

  // Pick a real upcoming batch for the Editorial Spotlight when unfiltered and catalog has enough trips.
  const spotlightBatch = useMemo(() => {
    if (activeCategory !== 'all') return null;
    const batches = data?.upcomingBatches ?? [];
    if (batches.length < 3) return null;
    const heroHeadline = (data?.hero?.headline ?? '').toLowerCase();
    return (
      batches.find((b) => !heroHeadline.includes(b.title.toLowerCase()) && b.seatsLeft > 0) ??
      batches.find((b) => b.seatsLeft > 0) ??
      batches[0]
    );
  }, [activeCategory, data?.upcomingBatches, data?.hero?.headline]);

  // Only show recently viewed trips that are currently published/available in live batches.
  const recentlyViewedBatches = useMemo(() => {
    if (recentSlugs.length === 0) return [];
    return recentSlugs
      .map((slug) => tripBySlug.get(slug))
      .filter((item): item is TripBatchCardData => Boolean(item));
  }, [recentSlugs, tripBySlug]);

  const isFirstLoad = isLoading && !data;
  const orderedSections = useMemo(() => {
    // Only the hero holds its place at first; guessing the rest would make the page jump.
    if (isFirstLoad) return DEFAULT_SECTIONS.slice(0, 1);
    const source = data?.sections?.length ? data.sections : DEFAULT_SECTIONS;
    return [...source].filter((section) => section.visible).sort((a, b) => a.order - b.order);
  }, [data?.sections, isFirstLoad]);

  const bookingPaused = data?.siteSettings.onlineBookingEnabled === false ||
    data?.siteSettings.onlinePaymentsEnabled === false;
  const currentBatch = selectedBatch && data?.upcomingBatches.find(({ id }) => id === selectedBatch.id);
  const canReserve = !bookingPaused && currentBatch && !currentBatch.bookingClosed && currentBatch.seatsLeft > 0;
  useEffect(() => {
    if (selectedBatch && !canReserve) setSelectedBatch(null);
  }, [selectedBatch, canReserve]);
  const trustStrip = <TrustBadges badges={data?.siteSettings.trustBadges} />;

  const renderSection = (key: LandingSectionKey) => {
    switch (key) {
      case 'hero':
        return (
          <HeroSection
            key={key}
            hero={data?.hero ?? null}
            heroSlides={data?.heroSlides}
            heroAutoplayMs={data?.heroAutoplayMs}
            categories={categories}
            activeCategory={activeCategory}
            isLoading={isLoading}
            onSelectCategory={setActiveCategory}
            showCategoryPills={data?.batchDiscovery?.showCategoryPills ?? true}
            allTripsLabel={data?.siteSettings.sectionCopy?.allTripsLabel}
            categoryCounts={categoryCounts}
          />
        );
      case 'upcoming_batches':
        return (
          <div key={key} className="flex flex-col gap-12 sm:gap-16 md:gap-20">
            <UpcomingBatchesSection
              batches={filteredBatches}
              isLoading={isLoading}
              error={error}
              onRetry={onRetry}
              onReserve={bookingPaused ? undefined : setSelectedBatch}
              discovery={data?.batchDiscovery}
              batchesUpdatedAt={data?.batchesUpdatedAt}
              whatsappUrl={data?.siteSettings.whatsappUrl}
              siteTitle={data?.siteSettings.siteTitle}
              isSaved={isSaved}
              onToggleSave={toggleSaved}
            />
            {spotlightBatch && !isLoading && !error && (
              <EditorialSpotlight batch={spotlightBatch} />
            )}
          </div>
        );
      case 'social_gallery':
        return (
          <div key={key} className="flex flex-col gap-10 sm:gap-14">
            <RidgeDivider variant="hairline" tone="champagne" />
            <SocialGallerySection
              gallery={data?.socialGallery ?? null}
              isLoading={isLoading}
              layout={data?.siteSettings.galleryLayout}
            />
          </div>
        );
      case 'reviews':
        return (
          <ReviewsSection
            key={key}
            reviews={data?.reviews}
            allowSubmissions
            layout={data?.siteSettings.storiesLayout}
            copy={data?.siteSettings.sectionCopy}
            tripSlugByTitle={tripSlugByTitle}
          />
        );
      case 'beginner_guide':
        return <BeginnerGuideSection key={key} guide={data?.beginnerGuide} />;
      case 'faqs':
        return <FaqAccordion key={key} faqs={data?.faqs} idPrefix="landing-faq" sectionId="faqs" />;
    }
  };

  return (
    <div id="top" className="min-h-screen flex flex-col bg-surface text-on-surface font-body">
      <ExpeditionPreloader />
      <Seo
        title={data?.siteSettings.tagline}
        siteTitle={data?.siteSettings.siteTitle}
        siteTitleFirst
        description={data?.hero?.subheadline || data?.siteSettings.footerSummary}
        path="/"
        image={data?.hero?.imageUrl}
        imageAlt={data?.hero?.imageAlt}
      />
      <AnnouncementBar announcement={data?.announcement ?? null} />

      <Navbar
        siteSettings={data?.siteSettings ?? null}
        categories={categories}
        serviceStatus={serviceStatus}
        onSelectCategory={setActiveCategory}
        onOpenStatusDrawer={() => setIsStatusDrawerOpen(true)}
        isHomepage
        savedCount={savedTripsList.length}
        onOpenSavedDrawer={() => setIsSavedDrawerOpen(true)}
      />

      <main className={`${isFirstLoad ? 'min-h-[120svh] ' : ''}flex-1 w-full max-w-6xl mx-auto flex flex-col gap-12 sm:gap-16 md:gap-24 px-4 sm:px-5 md:px-gutter-xl py-gutter-md sm:py-gutter-lg md:py-gutter-xl pb-16 md:pb-24 [&>section+section]:border-t [&>section+section]:border-stone-300/60 [&>section+section]:pt-12 sm:[&>section+section]:pt-16 md:[&>section+section]:pt-24`}>
        {/* Trust badges sit directly under the hero, or lead the page when the hero is hidden. */}
        {!orderedSections.some((section) => section.key === 'hero') && trustStrip}
        {orderedSections.map((section) =>
          section.key === 'hero' ? (
            // One block, so the thin trust strip hugs the hero instead of getting a full
            // section's gap, hairline and top padding on both sides.
            <div key={section.key} className="flex flex-col gap-gutter-lg">
              {renderSection(section.key)}
              {trustStrip}
            </div>
          ) : (
            renderSection(section.key)
          ),
        )}
        {recentlyViewedBatches.length > 0 && (
          <section aria-label="Recently viewed trips" className="flex flex-col gap-gutter-md">
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
              <div>
                <p className="font-label text-label-sm uppercase tracking-[0.14em] text-champagne-ink">
                  Continue exploring
                </p>
                <h2 className="font-display text-headline-sm text-on-surface">
                  Recently viewed
                </h2>
              </div>
              <button
                type="button"
                onClick={clearRecent}
                className="min-h-[44px] px-gutter-sm font-label text-label-sm text-on-surface-variant underline underline-offset-4 hover:text-primary"
              >
                Clear history
              </button>
            </div>
            <div className="scrollbar-none -mx-4 px-4 flex overflow-x-auto snap-x snap-mandatory scroll-px-4 gap-gutter-sm sm:mx-0 sm:px-0 sm:grid sm:grid-cols-2 lg:grid-cols-3 sm:gap-gutter-md sm:overflow-visible">
              {recentlyViewedBatches.map((item) => (
                <Link
                  key={item.tripSlug}
                  to={`/destinations/${item.tripSlug}`}
                  className="snap-start shrink-0 w-[78vw] sm:w-auto flex items-center gap-gutter-md p-3 rounded-2xl border border-champagne/25 bg-surface-container-lowest hover:border-champagne/50 shadow-card transition-colors"
                >
                  <img
                    src={item.imageUrl || undefined}
                    alt={item.imageAlt}
                    loading="lazy"
                    className="h-16 w-16 rounded-xl object-cover shrink-0 bg-surface-container"
                  />
                  <div className="min-w-0 flex flex-col gap-0.5">
                    <span className="font-headline text-title-sm text-on-surface truncate">
                      {item.title}
                    </span>
                    <span className="font-mono text-mono-sm text-secondary tabular-nums">
                      {item.priceFormatted}
                    </span>
                  </div>
                </Link>
              ))}
            </div>
            {savedSlugs.length > 0 && (
              <p className="font-body text-label-sm text-on-surface-variant">
                {savedSlugs.length} saved {savedSlugs.length === 1 ? 'trip' : 'trips'} stored on this device.
              </p>
            )}
          </section>
        )}
      </main>

      <ClosingBanner siteSettings={data?.siteSettings ?? null} />

      <Footer
        siteSettings={data?.siteSettings ?? null}
        serviceStatus={serviceStatus}
        onOpenStatusDrawer={() => setIsStatusDrawerOpen(true)}
        clearFloatingButton={Boolean(data?.siteSettings.whatsappUrl)}
      />

      <WhatsAppFloat whatsappUrl={data?.siteSettings.whatsappUrl ?? null} />
      <LeadCapturePopup settings={data?.siteSettings} />

      <SavedTripsDrawer
        isOpen={isSavedDrawerOpen}
        onClose={() => setIsSavedDrawerOpen(false)}
        savedTrips={savedTripsList}
        onRemove={toggleSaved}
        onClearAll={clearSaved}
      />

      <ServiceStatusDrawer
        isOpen={isStatusDrawerOpen}
        serviceStatus={serviceStatus}
        onClose={() => setIsStatusDrawerOpen(false)}
        onRefresh={onRefreshStatus}
      />

      <QuickReserveModal batch={canReserve ? currentBatch : null} onClose={() => setSelectedBatch(null)} />
    </div>
  );
}

