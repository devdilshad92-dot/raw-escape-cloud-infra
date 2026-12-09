import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowBackIcon,
  CancelCircleIcon,
  CheckCircleIcon,
  ExpandMoreIcon,
  LocationPinIcon,
  ShareIcon,
} from '../components/common/Icons';
import { Footer } from '../components/landing/Footer';
import { Navbar } from '../components/landing/Navbar';
import { ServiceStatusDrawer } from '../components/landing/ServiceStatusDrawer';
import { WhatsAppFloat } from '../components/landing/WhatsAppFloat';
import { PriceTag } from '../components/common/PriceTag';
import { TrustBadges } from '../components/common/TrustBadges';
import { FaqAccordion } from '../components/landing/FaqAccordion';
import { BrochureDownload } from '../components/destinations/BrochureDownload';
import { WaitlistForm } from '../components/destinations/WaitlistForm';
import { PackageSelector } from '../components/destinations/PackageSelector';
import { GearRateCard } from '../components/destinations/GearRateCard';
import { TripPackingList } from '../components/destinations/TripPackingList';
import { TrekActionBar } from '../components/destinations/TrekActionBar';
import { TrailWeatherCard } from '../components/destinations/TrailWeatherCard';
import { AltitudeLandmarkScale } from '../components/destinations/AltitudeLandmarkScale';
import { CostSplitterModal } from '../components/destinations/CostSplitterModal';
import { TripQuestionsSection } from '../components/destinations/TripQuestionsSection';
import {
  cheapestPackage,
  checkoutPath,
  findPackage,
  packagePriceLabels,
} from '../utils/tripPackages';
import { decodeGearParam, encodeGearParam, gearSelections, type GearQuantities } from '../utils/gear';
import { buildTripEnquiryMessage, buildWhatsAppPrefillUrl } from '../utils/whatsappPrefill';
import {
  fetchPublicServiceStatus,
  fetchPublicFaqs,
  fetchPublicSettings,
  fetchPublicTripDetail,
  fetchPublicTripQuestions,
} from '../services/landingApi';
import { SURFACE_ENTER_TRANSITION } from '../styles/motion';
import type {
  BatchAvailability,
  Faq,
  GalleryImage,
  PublicServiceStatus,
  SiteSettings,
  TripDetail,
  TripQuestionPublic,
} from '../types/landing';
import { Seo } from '../components/seo/Seo';
import { getPublicSiteUrl } from '../utils/seo';
import { buildTouristTripJsonLd } from '../utils/structuredData';
import { travelNotesToShow } from '../utils/travelInfo';
import { formatAltitude } from '../utils/altitude';
import { ApiError } from '../services/apiError';

const INITIAL_STATUS: PublicServiceStatus = {
  state: 'checking',
  summary: 'Checking service availability...',
  lastCheckedAt: null,
};

function formatDateRange(startDate: string, endDate: string): string {
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return `${startDate} – ${endDate}`;
  }
  const formatter = new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return `${formatter.format(start)} – ${formatter.format(end)}`;
}

/**
 * Trek Details & Itinerary (/destinations/:slug) page rendering dynamic trip catalog data.
 */
export function TrekDetailPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const requestedBatch = searchParams.get('batch');
  const requestedPackage = searchParams.get('package');
  const requestedTravellersParam = searchParams.get('travellers');
  const requestedGearParam = searchParams.get('gear');
  const requestedSplitParam = searchParams.get('split');

  const [siteSettings, setSiteSettings] = useState<SiteSettings | null>(null);
  const [faqs, setFaqs] = useState<Faq[]>([]);
  const [questions, setQuestions] = useState<TripQuestionPublic[]>([]);
  const [trip, setTrip] = useState<TripDetail | null>(null);
  const [serviceStatus, setServiceStatus] = useState<PublicServiceStatus>(INITIAL_STATUS);

  const [selectedImageIdx, setSelectedImageIdx] = useState<number>(0);
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [selectedPackageId, setSelectedPackageId] = useState<string | null>(null);
  const [travellers, setTravellers] = useState<number>(1);
  const [gearQuantities, setGearQuantities] = useState<GearQuantities>({});
  const [isSplitterOpen, setIsSplitterOpen] = useState<boolean>(false);
  const [expandedDays, setExpandedDays] = useState<number[]>([1]);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [isNotFound, setIsNotFound] = useState<boolean>(false);
  const [isStatusDrawerOpen, setIsStatusDrawerOpen] = useState<boolean>(false);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const refreshStatus = useCallback(async () => {
    setServiceStatus({
      state: 'checking',
      summary: 'Checking service availability...',
      lastCheckedAt: null,
    });
    const next = await fetchPublicServiceStatus();
    setServiceStatus(next);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setIsLoading(true);
    setError(null);
    setIsNotFound(false);
    setSelectedImageIdx(0);

    async function loadTrek() {
      try {
        const [settingsData, tripData, statusData] = await Promise.all([
          fetchPublicSettings(controller.signal),
          fetchPublicTripDetail(slug, controller.signal).catch((err: unknown) => {
            if (err instanceof ApiError && err.status === 404) {
              setIsNotFound(true);
            }
            throw err;
          }),
          fetchPublicServiceStatus(controller.signal),
        ]);
        setSiteSettings(settingsData);
        setTrip(tripData);
        setServiceStatus(statusData);

        const matchedBatch = requestedBatch
          ? tripData.batches.find((batch) => batch.id === requestedBatch)
          : undefined;
        const firstAvailable =
          matchedBatch ??
          tripData.batches.find((batch) => batch.seatsLeft > 0) ??
          tripData.batches[0] ??
          null;
        setSelectedBatchId(firstAvailable ? firstAvailable.id : null);

        if (requestedPackage && findPackage(tripData.packages, requestedPackage)) {
          setSelectedPackageId(requestedPackage);
        }

        const requestedTravellers = Number.parseInt(requestedTravellersParam ?? '', 10);
        if (Number.isFinite(requestedTravellers) && requestedTravellers >= 1 && requestedTravellers <= 20) {
          setTravellers(requestedTravellers);
        }

        const decodedGear = decodeGearParam(requestedGearParam, tripData.gearItems);
        setGearQuantities(decodedGear);

        if (requestedSplitParam === '1' && settingsData.costSplitter?.enabled) {
          setIsSplitterOpen(true);
        }

        setExpandedDays(tripData.itinerary.length > 0 ? [tripData.itinerary[0].day] : []);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setTrip(null);
        setError(err instanceof Error ? err.message : 'Unable to load trek details.');
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    }

    void loadTrek();
    return () => controller.abort();
  }, [
    slug,
    reloadNonce,
    requestedBatch,
    requestedPackage,
    requestedTravellersParam,
    requestedGearParam,
    requestedSplitParam,
  ]);

  // FAQs are supplementary: load them separately so a failure never blocks the trek page.
  useEffect(() => {
    const controller = new AbortController();
    fetchPublicFaqs(controller.signal)
      .then((data) => setFaqs(Array.isArray(data) ? data : []))
      .catch(() => setFaqs([]));
    return () => controller.abort();
  }, []);

  // Community Q&A is also supplementary and safe to fail quietly.
  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    fetchPublicTripQuestions(slug, controller.signal)
      .then((data) => setQuestions(Array.isArray(data) ? data : []))
      .catch(() => setQuestions([]));
    return () => controller.abort();
  }, [slug]);

  useEffect(() => {
    if (!shareFeedback) {
      return undefined;
    }
    const timer = window.setTimeout(() => setShareFeedback(null), 3000);
    return () => window.clearTimeout(timer);
  }, [shareFeedback]);

  const gallery = useMemo<GalleryImage[]>(() => {
    if (!trip) {
      return [];
    }
    if (trip.galleryImages.length > 0) {
      return trip.galleryImages;
    }
    return [{ url: trip.coverImageUrl, alt: trip.coverImageAlt }];
  }, [trip]);

  const travelNotes = travelNotesToShow(trip?.howToReach);
  const selectedBatch = useMemo<BatchAvailability | null>(() => {
    if (!trip || trip.batches.length === 0) {
      return null;
    }
    return trip.batches.find((batch) => batch.id === selectedBatchId) ?? trip.batches[0];
  }, [trip, selectedBatchId]);

  // The chosen package, defaulting to the cheapest; null for trips without packages.
  const selectedPackage =
    findPackage(trip?.packages, selectedPackageId) ?? cheapestPackage(trip?.packages);
  const startingPackage = cheapestPackage(trip?.packages);
  const startingPrice = startingPackage
    ? packagePriceLabels(startingPackage)
    : trip
      ? { price: trip.priceFormatted, originalPrice: trip.originalPriceFormatted ?? null }
      : null;
  const packagePrice = selectedPackage ? packagePriceLabels(selectedPackage) : null;
  // Per-seat price that applies to the current choice: the package price replaces batch prices.
  const activePrice = packagePrice
    ? packagePrice
    : selectedBatch
      ? {
          price: selectedBatch.priceFormatted,
          originalPrice: selectedBatch.originalPriceFormatted ?? null,
        }
      : startingPrice;

  // WhatsApp link pre-filled with this trip, the chosen departure, and the group size;
  // non click-to-chat links fall back to the configured URL unchanged.
  const whatsappHref = useMemo<string | null>(() => {
    const base = siteSettings?.whatsappUrl;
    if (!base || !trip) return base ?? null;
    return buildWhatsAppPrefillUrl(
      base,
      buildTripEnquiryMessage({
        siteTitle: siteSettings?.siteTitle,
        tripTitle: trip.title,
        batchDates: selectedBatch
          ? formatDateRange(selectedBatch.startDate, selectedBatch.endDate)
          : null,
        batchCode: selectedBatch?.batchCode ?? null,
        packageName: selectedPackage?.name ?? null,
        travellers,
      }),
    );
  }, [siteSettings, trip, selectedBatch, selectedPackage, travellers]);

  const toggleItineraryDay = (dayNumber: number) => {
    setExpandedDays((current) =>
      current.includes(dayNumber)
        ? current.filter((item) => item !== dayNumber)
        : [...current, dayNumber],
    );
  };

  const handleShare = async () => {
    const shareUrl = window.location.href;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
      }
      setShareFeedback('Trek link copied to clipboard.');
    } catch {
      setShareFeedback('Ready to share from your browser address bar.');
    }
  };

  const activePhoto = gallery[selectedImageIdx] ?? gallery[0] ?? null;

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      <Seo
        title={trip?.title}
        siteTitle={siteSettings?.siteTitle}
        description={trip?.shortDescription || trip?.description}
        path={trip ? `/destinations/${trip.slug}` : undefined}
        image={trip?.coverImageUrl}
        imageAlt={trip?.coverImageAlt}
        type="article"
        noindex={Boolean(error) && !trip}
        jsonLd={
          trip
            ? buildTouristTripJsonLd(trip, {
                siteTitle: siteSettings?.siteTitle,
                origin: getPublicSiteUrl(),
              })
            : null
        }
      />
      <Navbar
        siteSettings={siteSettings}
        serviceStatus={serviceStatus}
        onOpenStatusDrawer={() => setIsStatusDrawerOpen(true)}
      />

      <main className="flex-1 flex flex-col">
        {isLoading ? (
          <div
            aria-busy="true"
            aria-label="Loading trek details"
            className="max-w-5xl w-full mx-auto px-page-margin md:px-gutter-xl py-gutter-2xl flex flex-col gap-gutter-lg"
          >
            <div className="h-8 w-48 rounded bg-surface-container animate-pulse" />
            <div className="h-80 rounded-xl bg-surface-container-low border border-outline-variant animate-pulse" />
            <div className="grid grid-cols-2 md:grid-cols-4 gap-gutter-md">
              {[1, 2, 3, 4].map((slot) => (
                <div
                  key={slot}
                  className="h-24 rounded-lg bg-surface-container-low border border-outline-variant animate-pulse"
                />
              ))}
            </div>
          </div>
        ) : error || !trip ? (
          <div className="max-w-3xl w-full mx-auto px-page-margin py-gutter-2xl">
            <div
              role="alert"
              className="rounded-xl border border-error/30 bg-error-container/40 p-gutter-xl text-center flex flex-col items-center gap-gutter-md"
            >
              <h1 className="font-headline text-headline-md text-on-surface">
                {isNotFound ? "This trek isn't available" : 'Trek details unavailable'}
              </h1>
              <p className="font-body text-body-md text-on-surface-variant">
                {isNotFound
                  ? 'It may have been removed or the link may be incorrect. Browse our other destinations instead.'
                  : (error ?? 'This expedition could not be found.')}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-gutter-sm">
                {!isNotFound && (
                  <button
                    type="button"
                    onClick={() => setReloadNonce((value) => value + 1)}
                    className="min-h-[44px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg"
                  >
                    Retry
                  </button>
                )}
                <Link
                  to="/destinations"
                  className="min-h-[44px] px-gutter-lg rounded-md border border-outline bg-surface text-on-surface font-label text-label-lg inline-flex items-center"
                >
                  Back to Destinations
                </Link>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="border-b border-outline-variant bg-surface-container-low/80 backdrop-blur-sm">
              <div className="max-w-5xl mx-auto px-page-margin md:px-gutter-xl py-gutter-md flex flex-wrap items-center justify-between gap-gutter-sm">
                <Link
                  to="/destinations"
                  className="inline-flex items-center gap-gutter-xs font-label text-label-lg text-on-surface-variant hover:text-primary transition-colors"
                >
                  <ArrowBackIcon className="w-4 h-4" />
                  <span>All Destinations</span>
                </Link>

                <div className="flex items-center gap-gutter-sm">
                  {selectedBatch && (
                    <span className="px-gutter-sm py-gutter-xs rounded bg-primary-container text-on-primary-container font-mono text-mono-sm">
                      {selectedBatch.batchCode}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleShare}
                    aria-label="Share this trek"
                    className="min-h-[40px] px-gutter-md rounded-md border border-outline bg-surface text-on-surface font-label text-label-md hover:bg-surface-container transition-colors inline-flex items-center gap-gutter-xs"
                  >
                    <ShareIcon className="w-4 h-4" />
                    <span>Share</span>
                  </button>
                </div>
              </div>
            </div>

            {shareFeedback && (
              <div
                role="status"
                className="max-w-5xl w-full mx-auto px-page-margin md:px-gutter-xl pt-gutter-md"
              >
                <p className="px-gutter-md py-gutter-sm rounded-md bg-primary-container text-on-primary-container font-body text-body-sm">
                  {shareFeedback}
                </p>
              </div>
            )}

            <div className="max-w-5xl w-full mx-auto px-3.5 sm:px-page-margin md:px-gutter-xl pt-6 pb-24 md:py-gutter-xl space-y-6 md:space-y-0 md:flex md:flex-col md:gap-gutter-2xl">
              <header className="flex flex-col gap-gutter-md">
                <div className="flex flex-wrap items-center gap-gutter-xs">
                  <span className="px-gutter-sm py-gutter-xs rounded bg-primary text-on-primary font-mono text-mono-sm">
                    {trip.difficulty}
                  </span>
                  {trip.categories.map((category) => (
                    <span
                      key={category.id}
                      className="px-gutter-sm py-gutter-xs rounded-full bg-surface-container text-on-surface-variant font-label text-label-sm"
                    >
                      {category.label}
                    </span>
                  ))}
                </div>
                <h1 className="font-headline text-headline-lg md:text-display-md text-on-surface">
                  {trip.title}
                </h1>
                <p className="font-body text-body-lg text-on-surface-variant">
                  {trip.locationSummary} • {trip.durationLabel}
                </p>
              </header>

              {activePhoto && (
                <section aria-label="Trek photo gallery" className="flex flex-col gap-gutter-sm">
                  <div className="relative aspect-[16/9] w-full rounded-xl overflow-hidden bg-surface-container border border-outline-variant">
                    <motion.img
                      key={activePhoto.url}
                      initial={{ opacity: 0.6 }}
                      animate={{ opacity: 1 }}
                      transition={SURFACE_ENTER_TRANSITION}
                      src={activePhoto.url}
                      alt={activePhoto.alt}
                      className="w-full h-full object-cover"
                    />
                    {activePhoto.caption && (
                      <p className="absolute bottom-3 left-3 px-gutter-md py-gutter-xs rounded bg-scrim/70 text-surface font-body text-body-sm">
                        {activePhoto.caption}
                      </p>
                    )}
                  </div>

                  {gallery.length > 1 && (
                    <div className="flex gap-gutter-sm overflow-x-auto snap-x snap-mandatory touch-pan-x pb-1">
                      {gallery.map((photo, index) => {
                        const isSelected = index === selectedImageIdx;
                        return (
                          <button
                            key={`${photo.url}-${index}`}
                            type="button"
                            aria-pressed={isSelected}
                            aria-label={`View gallery image ${index + 1}: ${photo.alt}`}
                            onClick={() => setSelectedImageIdx(index)}
                            className={
                              isSelected
                                ? 'w-24 h-16 shrink-0 rounded-md overflow-hidden border-2 border-primary'
                                : 'w-24 h-16 shrink-0 rounded-md overflow-hidden border border-outline-variant opacity-75 hover:opacity-100 transition-opacity'
                            }
                          >
                            <img
                              src={photo.url}
                              alt={photo.alt}
                              className="w-full h-full object-cover"
                            />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}

              <section
                aria-label="Quick trek specs"
                className={`grid grid-cols-2 gap-3 sm:gap-gutter-md ${trip.maxAltitudeM ? 'md:grid-cols-3 lg:grid-cols-5' : 'md:grid-cols-4'}`}
              >
                <div className="p-3.5 sm:p-gutter-md rounded-lg bg-surface-container-low border border-outline-variant">
                  <p className="font-mono text-mono-sm text-on-surface-variant">Duration</p>
                  <p className="font-headline text-title-md text-on-surface mt-1">
                    {trip.durationLabel}
                  </p>
                </div>
                <div className="p-3.5 sm:p-gutter-md rounded-lg bg-surface-container-low border border-outline-variant">
                  <p className="font-mono text-mono-sm text-on-surface-variant">Difficulty</p>
                  <p className="font-headline text-title-md text-on-surface mt-1">
                    {trip.difficulty}
                  </p>
                </div>
                {trip.maxAltitudeM ? (
                  <div className="p-3.5 sm:p-gutter-md rounded-lg bg-surface-container-low border border-outline-variant">
                    <p className="font-mono text-mono-sm text-on-surface-variant">Max Altitude</p>
                    <p
                      data-testid="trip-max-altitude"
                      className="font-headline text-title-md text-on-surface mt-1"
                    >
                      {formatAltitude(trip.maxAltitudeM)}
                    </p>
                  </div>
                ) : null}
                <div className="p-3.5 sm:p-gutter-md rounded-lg bg-surface-container-low border border-outline-variant">
                  <p className="font-mono text-mono-sm text-on-surface-variant">Region</p>
                  <p className="font-headline text-title-md text-on-surface mt-1">
                    {trip.locationSummary}
                  </p>
                </div>
                <div className="p-3.5 sm:p-gutter-md rounded-lg bg-surface-container-low border border-outline-variant">
                  <p className="font-mono text-mono-sm text-on-surface-variant">Starting From</p>
                  <div className="mt-1">
                    <PriceTag
                      price={startingPrice?.price ?? trip.priceFormatted}
                      originalPrice={startingPrice?.originalPrice}
                      className="flex flex-col items-start"
                    />
                  </div>
                </div>
              </section>

              <TrustBadges badges={siteSettings?.trustBadges} />

              {siteSettings?.liveWeather &&
                (Boolean(trip.trailCondition) ||
                  Boolean(trip.trailStatusNote) ||
                  (siteSettings.liveWeather.enabled && Boolean(trip.hasWeatherLocation))) && (
                  <TrailWeatherCard
                    tripSlug={trip.slug}
                    config={siteSettings.liveWeather}
                    trailCondition={trip.trailCondition}
                    trailStatusNote={trip.trailStatusNote}
                    hasWeatherLocation={trip.hasWeatherLocation}
                  />
                )}

              {trip.maxAltitudeM &&
                siteSettings?.altitudeScale &&
                siteSettings.altitudeScale.enabled && (
                  <AltitudeLandmarkScale
                    tripTitle={trip.title}
                    maxAltitudeM={trip.maxAltitudeM}
                    config={siteSettings.altitudeScale}
                  />
                )}

              {trip.groupDiscountMinSeats && trip.groupDiscountPercent ? (
                <p
                  data-testid="group-discount-note"
                  className="px-gutter-md py-gutter-sm rounded-md bg-primary-container text-on-primary-container font-body text-body-md"
                >
                  Travelling as a group? Book {trip.groupDiscountMinSeats} or more seats together
                  and save {trip.groupDiscountPercent}% automatically at checkout.
                </p>
              ) : null}

              {(trip.description || trip.shortDescription) && (
                <section aria-labelledby="overview-heading" className="flex flex-col gap-gutter-sm">
                  <h2 id="overview-heading" className="font-headline text-headline-md text-on-surface">
                    Expedition Overview
                  </h2>
                  <p className="font-body text-body-lg text-on-surface-variant whitespace-pre-line">
                    {trip.description ?? trip.shortDescription}
                  </p>
                </section>
              )}

              {trip.packages && trip.packages.length > 0 && (
                <section aria-labelledby="packages-heading" className="flex flex-col gap-gutter-md">
                  <div className="flex flex-col gap-1">
                    <h2 id="packages-heading" className="font-headline text-headline-md text-on-surface">
                      Choose Your Package
                    </h2>
                    <p className="font-body text-body-md text-on-surface-variant">
                      Prices are per seat and apply to every departure date.
                    </p>
                  </div>
                  <PackageSelector
                    packages={trip.packages}
                    selectedId={selectedPackage?.id ?? null}
                    onSelect={setSelectedPackageId}
                    labelledBy="packages-heading"
                  />
                </section>
              )}

              <section aria-labelledby="batches-heading" className="flex flex-col gap-gutter-md">
                <div className="flex items-baseline justify-between gap-gutter-sm">
                  <h2 id="batches-heading" className="font-headline text-headline-md text-on-surface">
                    Upcoming Batches &amp; Seat Availability
                  </h2>
                  <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                    {trip.batches.length} {trip.batches.length === 1 ? 'batch' : 'batches'}
                  </span>
                </div>

                {trip.batches.length === 0 ? (
                  <div className="p-gutter-lg rounded-lg border border-outline-variant bg-surface-container-low">
                    <p className="font-body text-body-md text-on-surface-variant">
                      No upcoming departure dates are currently open for online booking.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
                    {trip.batches.map((batch) => {
                      const isSelected = selectedBatch?.id === batch.id;
                      const safeTotal = Math.max(batch.totalSeats, 1);
                      const fillPercent = Math.min(
                        100,
                        Math.max(0, Math.round((batch.seatsFilled / safeTotal) * 100)),
                      );
                      const isSoldOut = batch.seatsLeft <= 0;

                      return (
                        <button
                          key={batch.id}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => setSelectedBatchId(batch.id)}
                          className={
                            isSelected
                              ? 'text-left p-gutter-lg rounded-lg border-2 border-primary bg-primary-container/25 flex flex-col gap-gutter-sm transition-colors'
                              : 'text-left p-gutter-lg rounded-lg border border-outline-variant bg-surface-container-low hover:border-secondary transition-colors flex flex-col gap-gutter-sm'
                          }
                        >
                          <div className="flex items-center justify-between gap-gutter-sm">
                            <span className="px-gutter-sm py-0.5 rounded bg-primary text-on-primary font-mono text-mono-sm">
                              {batch.batchCode}
                            </span>
                            <PriceTag
                              price={packagePrice ? packagePrice.price : batch.priceFormatted}
                              originalPrice={
                                packagePrice
                                  ? packagePrice.originalPrice
                                  : batch.originalPriceFormatted
                              }
                            />
                          </div>
                          <p className="font-headline text-title-md text-on-surface">
                            {formatDateRange(batch.startDate, batch.endDate)}
                          </p>
                          <div className="flex items-center justify-between gap-gutter-sm">
                            <span className="font-mono text-mono-sm text-secondary tabular-nums">
                              {isSoldOut ? 'Batch full' : `${batch.seatsLeft} seats left`}
                            </span>
                            <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                              {batch.seatsFilled} / {batch.totalSeats} filled
                            </span>
                          </div>
                          <div
                            role="progressbar"
                            aria-valuenow={fillPercent}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-label={`${batch.batchCode} seat availability`}
                            className="w-full h-2 rounded-full bg-surface-container overflow-hidden"
                          >
                            <div
                              style={{ transform: `scaleX(${fillPercent / 100})` }}
                              className="h-full w-full origin-left bg-secondary rounded-full"
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {(whatsappHref || (siteSettings?.costSplitter?.enabled && trip.batches.length > 0)) && (
                  <div
                    aria-label="Group planning and WhatsApp actions"
                    role="group"
                    className="p-gutter-md rounded-lg border border-outline-variant bg-surface flex flex-wrap items-center justify-between gap-gutter-md"
                  >
                    <div className="flex items-center gap-gutter-sm">
                      <span className="font-label text-label-md text-on-surface-variant">
                        Travellers
                      </span>
                      <button
                        type="button"
                        aria-label="Fewer travellers"
                        disabled={travellers <= 1}
                        onClick={() => setTravellers((n) => Math.max(1, n - 1))}
                        className="w-9 h-9 rounded-md border border-outline-variant bg-surface-container-low disabled:opacity-40"
                      >
                        −
                      </button>
                      <span
                        data-testid="enquiry-travellers"
                        className="w-6 text-center font-mono text-title-sm tabular-nums"
                      >
                        {travellers}
                      </span>
                      <button
                        type="button"
                        aria-label="More travellers"
                        disabled={travellers >= 20}
                        onClick={() => setTravellers((n) => Math.min(20, n + 1))}
                        className="w-9 h-9 rounded-md border border-outline-variant bg-surface-container-low disabled:opacity-40"
                      >
                        +
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-gutter-sm">
                      {siteSettings?.costSplitter?.enabled && trip.batches.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setIsSplitterOpen(true)}
                          className="min-h-[44px] px-gutter-lg rounded-md border border-primary text-primary hover:bg-primary-container/25 font-label text-label-lg inline-flex items-center justify-center"
                        >
                          {siteSettings.costSplitter.openLabel}
                        </button>
                      )}
                      {whatsappHref && (
                        <a
                          href={whatsappHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[44px] px-gutter-lg rounded-md bg-success text-on-success font-label text-label-lg inline-flex items-center justify-center"
                        >
                          Ask on WhatsApp
                        </a>
                      )}
                    </div>
                  </div>
                )}

                {selectedBatch && selectedBatch.seatsLeft <= 0 && (
                  <div id="batch-waitlist" className="scroll-mt-24">
                    <WaitlistForm
                      key={selectedBatch.id}
                      batch={selectedBatch}
                      batchLabel={selectedBatch.batchCode}
                    />
                  </div>
                )}
              </section>

              <section aria-labelledby="itinerary-heading" className="flex flex-col gap-gutter-md">
                <h2 id="itinerary-heading" className="font-headline text-headline-md text-on-surface">
                  Day-by-Day Itinerary
                </h2>

                {trip.itinerary.length === 0 ? (
                  <p className="font-body text-body-md text-on-surface-variant">
                    Detailed itinerary schedule will be shared upon batch confirmation.
                  </p>
                ) : (
                  <div className="flex flex-col gap-gutter-sm">
                    {trip.itinerary.map((item) => {
                      const isExpanded = expandedDays.includes(item.day);
                      return (
                        <article
                          key={item.day}
                          className="rounded-lg border border-outline-variant bg-surface-container-low overflow-hidden"
                        >
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() => toggleItineraryDay(item.day)}
                            className="w-full px-gutter-lg py-gutter-md flex items-center justify-between gap-gutter-md text-left hover:bg-surface-container transition-colors"
                          >
                            <div className="flex items-center gap-gutter-md">
                              <span className="px-gutter-sm py-gutter-xs rounded bg-primary-container text-on-primary-container font-mono text-mono-sm shrink-0">
                                Day {item.day}
                              </span>
                              <h3 className="font-headline text-title-md text-on-surface">
                                {item.title}
                              </h3>
                            </div>
                            <ExpandMoreIcon
                              className={`w-5 h-5 text-on-surface-variant shrink-0 transition-transform duration-200 ${
                                isExpanded ? 'rotate-180' : 'rotate-0'
                              }`}
                            />
                          </button>
                          <AnimatePresence initial={false}>
                            {isExpanded && (
                              <motion.div
                                initial={{ opacity: 0, y: -4 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -4 }}
                                transition={SURFACE_ENTER_TRANSITION}
                                className="px-gutter-lg pb-gutter-lg pt-gutter-xs border-t border-outline-variant/60"
                              >
                                <p className="font-body text-body-md text-on-surface-variant">
                                  {item.description}
                                </p>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>

              {(trip.inclusions.length > 0 || trip.exclusions.length > 0) && (
                <section
                  aria-label="Inclusions and exclusions"
                  className="grid grid-cols-1 md:grid-cols-2 gap-gutter-lg"
                >
                  <div className="p-gutter-lg rounded-lg border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-md">
                    <h2 className="font-headline text-title-lg text-on-surface">
                      What&apos;s Included
                    </h2>
                    {trip.inclusions.length === 0 ? (
                      <p className="font-body text-body-sm text-on-surface-variant">
                        No inclusions listed.
                      </p>
                    ) : (
                      <ul className="flex flex-col gap-gutter-sm">
                        {trip.inclusions.map((item) => (
                          <li key={item} className="flex items-start gap-gutter-sm">
                            <CheckCircleIcon className="w-5 h-5 text-success shrink-0 mt-0.5" />
                            <span className="font-body text-body-md text-on-surface">{item}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="p-gutter-lg rounded-lg border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-md">
                    <h2 className="font-headline text-title-lg text-on-surface">
                      What&apos;s Excluded
                    </h2>
                    {trip.exclusions.length === 0 ? (
                      <p className="font-body text-body-sm text-on-surface-variant">
                        No exclusions listed.
                      </p>
                    ) : (
                      <ul className="flex flex-col gap-gutter-sm">
                        {trip.exclusions.map((item) => (
                          <li key={item} className="flex items-start gap-gutter-sm">
                            <CancelCircleIcon className="w-5 h-5 text-error shrink-0 mt-0.5" />
                            <span className="font-body text-body-md text-on-surface">{item}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </section>
              )}

              <TripPackingList groups={trip.packingList} />

              {trip.gearItems && trip.gearItems.length > 0 && (
                <GearRateCard items={trip.gearItems} />
              )}

              {trip.pickupPoints.length > 0 && (
                <section aria-labelledby="pickups-heading" className="flex flex-col gap-gutter-md">
                  <h2 id="pickups-heading" className="font-headline text-headline-md text-on-surface">
                    Boarding &amp; Pickup Points
                  </h2>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter-md">
                    {trip.pickupPoints.map((point) => (
                      <div
                        key={`${point.name}-${point.time}`}
                        className="p-gutter-md rounded-lg border border-outline-variant bg-surface-container-low flex items-start gap-gutter-sm"
                      >
                        <LocationPinIcon className="w-5 h-5 text-primary shrink-0 mt-0.5" />
                        <div className="flex flex-col gap-gutter-xs">
                          <div className="flex flex-wrap items-center gap-gutter-xs">
                            <h3 className="font-headline text-title-sm text-on-surface">
                              {point.name}
                            </h3>
                            <span className="px-2 py-0.5 rounded bg-surface-container font-mono text-mono-sm text-primary">
                              {point.time}
                            </span>
                          </div>
                          {point.location && (
                            <p className="font-body text-body-sm text-on-surface-variant">
                              {point.location}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {travelNotes.length > 0 && (
                <section aria-labelledby="how-to-reach-heading" className="flex flex-col gap-gutter-md">
                  <h2
                    id="how-to-reach-heading"
                    className="font-headline text-headline-md text-on-surface"
                  >
                    How to Reach
                  </h2>
                  <dl className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
                    {travelNotes.map((item) => (
                      <div
                        key={item.key}
                        data-testid={`how-to-reach-${item.key}`}
                        className="p-gutter-md rounded-lg border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-xs"
                      >
                        <dt className="font-headline text-title-sm text-on-surface">
                          {item.label}
                        </dt>
                        <dd className="font-body text-body-md text-on-surface-variant whitespace-pre-line">
                          {item.note}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
              )}

              {trip.cancellationPolicy && (
                <section
                  aria-labelledby="cancellation-policy-heading"
                  className="flex flex-col gap-gutter-sm p-gutter-lg rounded-lg border border-outline-variant bg-surface-container-low"
                >
                  <h2
                    id="cancellation-policy-heading"
                    className="font-headline text-headline-sm text-on-surface"
                  >
                    Cancellation Policy
                  </h2>
                  <p className="font-body text-body-md text-on-surface-variant whitespace-pre-line">
                    {trip.cancellationPolicy}
                  </p>
                </section>
              )}

              <TripQuestionsSection
                tripSlug={trip.slug}
                tripTitle={trip.title}
                questions={questions}
              />

              <BrochureDownload slug={trip.slug} tripTitle={trip.title} />

              <FaqAccordion faqs={faqs} idPrefix="trek-faq" />
            </div>

            <TrekActionBar
              contextLabel={[
                selectedPackage?.name,
                selectedBatch?.batchCode,
                selectedBatch
                  ? selectedBatch.seatsLeft > 0
                    ? `${selectedBatch.seatsLeft} seats left`
                    : 'Batch full'
                  : 'No open dates',
              ]
                .filter(Boolean)
                .join(' · ')}
              price={activePrice?.price ?? trip.priceFormatted}
              originalPrice={activePrice?.originalPrice}
              action={
                selectedBatch && selectedBatch.seatsLeft > 0
                  ? {
                      kind: 'book',
                      href: checkoutPath(selectedBatch.id, selectedPackage?.id, {
                        seats: travellers,
                        gearParam: encodeGearParam(gearSelections(trip.gearItems, gearQuantities)),
                      }),
                    }
                  : selectedBatch
                    ? { kind: 'waitlist' }
                    : { kind: 'browse' }
              }
              whatsappHref={whatsappHref}
            />

            {siteSettings?.costSplitter && (
              <CostSplitterModal
                isOpen={isSplitterOpen}
                onClose={() => setIsSplitterOpen(false)}
                config={siteSettings.costSplitter}
                trip={trip}
                batches={trip.batches}
                selectedBatchId={selectedBatch?.id ?? null}
                onSelectBatch={setSelectedBatchId}
                selectedPackage={selectedPackage}
                onSelectPackage={setSelectedPackageId}
                travellers={travellers}
                onChangeTravellers={setTravellers}
                gearQuantities={gearQuantities}
                onChangeGearQuantities={setGearQuantities}
              />
            )}
          </>
        )}
      </main>

      <Footer
        siteSettings={siteSettings}
        serviceStatus={serviceStatus}
        onOpenStatusDrawer={() => setIsStatusDrawerOpen(true)}
      />

      <ServiceStatusDrawer
        isOpen={isStatusDrawerOpen}
        serviceStatus={serviceStatus}
        onClose={() => setIsStatusDrawerOpen(false)}
        onRefresh={refreshStatus}
      />

      {/* The action bar carries WhatsApp on phones; the float sits cleanly on wider screens. */}
      <WhatsAppFloat whatsappUrl={whatsappHref} placementClassName="hidden md:inline-flex md:bottom-28" />
    </div>
  );
}

