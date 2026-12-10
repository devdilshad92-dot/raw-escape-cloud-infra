import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { TrustBadges } from '../components/common/TrustBadges';
import { AnnouncementBar } from '../components/landing/AnnouncementBar';
import { Footer } from '../components/landing/Footer';
import { HeroSection } from '../components/landing/HeroSection';
import { Navbar } from '../components/landing/Navbar';
import { QuickReserveModal } from '../components/landing/QuickReserveModal';
import { BeginnerGuideSection } from '../components/landing/BeginnerGuideSection';
import { FaqAccordion } from '../components/landing/FaqAccordion';
import { ReviewsSection } from '../components/landing/ReviewsSection';
import { ServiceStatusDrawer } from '../components/landing/ServiceStatusDrawer';
import { SocialGallerySection } from '../components/landing/SocialGallerySection';
import { UpcomingBatchesSection } from '../components/landing/UpcomingBatchesSection';
import { WhatsAppFloat } from '../components/landing/WhatsAppFloat';
import { SummitTrailHeroAccent } from '../components/SummitTrailHeroAccent';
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
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const { hash } = useLocation();

  // Menu links from other pages arrive as /#section; jump there once sections render.
  useEffect(() => {
    if (isLoading || !hash) return;
    document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView?.();
  }, [isLoading, hash]);
  const [isStatusDrawerOpen, setIsStatusDrawerOpen] = useState<boolean>(false);
  const [selectedBatch, setSelectedBatch] = useState<TripBatchCardData | null>(null);

  const categories = data?.categories ?? [];

  const filteredBatches = useMemo(() => {
    const batches = data?.upcomingBatches ?? [];
    if (activeCategory === 'all') {
      return batches;
    }
    return batches.filter((batch) => batch.categorySlugs.includes(activeCategory));
  }, [data?.upcomingBatches, activeCategory]);

  const orderedSections = useMemo(() => {
    const source = data?.sections?.length ? data.sections : DEFAULT_SECTIONS;
    return [...source].filter((section) => section.visible).sort((a, b) => a.order - b.order);
  }, [data?.sections]);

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
          />
        );
      case 'upcoming_batches':
        return (
          <UpcomingBatchesSection
            key={key}
            batches={filteredBatches}
            isLoading={isLoading}
            error={error}
            onRetry={onRetry}
            onReserve={setSelectedBatch}
            discovery={data?.batchDiscovery}
            batchesUpdatedAt={data?.batchesUpdatedAt}
            whatsappUrl={data?.siteSettings.whatsappUrl}
            siteTitle={data?.siteSettings.siteTitle}
          />
        );
      case 'social_gallery':
        return (
          <SocialGallerySection
            key={key}
            gallery={data?.socialGallery ?? null}
            isLoading={isLoading}
            layout={data?.siteSettings.galleryLayout}
          />
        );
      case 'reviews':
        return (
          <ReviewsSection
            key={key}
            reviews={data?.reviews}
            allowSubmissions
            layout={data?.siteSettings.storiesLayout}
            copy={data?.siteSettings.sectionCopy}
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
      />

      <main className="flex-1 w-full max-w-6xl mx-auto flex flex-col gap-16 md:gap-24 px-5 md:px-gutter-xl py-gutter-lg md:py-gutter-xl pb-16 md:pb-24 [&>section+section]:border-t [&>section+section]:border-stone-300/60 [&>section+section]:pt-16 md:[&>section+section]:pt-24">
        {/* Trust badges sit directly under the hero, or lead the page when the hero is hidden. */}
        {!orderedSections.some((section) => section.key === 'hero') && trustStrip}
        {orderedSections.map((section) =>
          section.key === 'hero' ? (
            // One block, so the thin trust strip hugs the hero instead of getting a full
            // section's gap, hairline and top padding on both sides.
            <div key={section.key} className="flex flex-col gap-gutter-lg">
              {renderSection(section.key)}
              {trustStrip}
              <SummitTrailHeroAccent className="mt-2" />
            </div>
          ) : (
            renderSection(section.key)
          ),
        )}
      </main>

      <Footer
        siteSettings={data?.siteSettings ?? null}
        serviceStatus={serviceStatus}
        onOpenStatusDrawer={() => setIsStatusDrawerOpen(true)}
        clearFloatingButton={Boolean(data?.siteSettings.whatsappUrl)}
      />

      <WhatsAppFloat whatsappUrl={data?.siteSettings.whatsappUrl ?? null} />
      <LeadCapturePopup settings={data?.siteSettings} />

      <ServiceStatusDrawer
        isOpen={isStatusDrawerOpen}
        serviceStatus={serviceStatus}
        onClose={() => setIsStatusDrawerOpen(false)}
        onRefresh={onRefreshStatus}
      />

      <QuickReserveModal batch={selectedBatch} onClose={() => setSelectedBatch(null)} />
    </div>
  );
}

