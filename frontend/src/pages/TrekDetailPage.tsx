import { canBookOnline } from '../utils/batchSeats';
import { AnimatePresence, motion } from 'framer-motion';
import { Clock, Gauge, MapPin, Mountain, Tag, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { resolvePublicRedirect } from '../services/cmsDepthApi';
import {
  ArrowBackIcon,
  CancelCircleIcon,
  CheckCircleIcon,
  ExpandMoreIcon,
  LocationPinIcon,
  ShareIcon,
  WhatsAppIcon,
} from '../components/common/Icons';
import { TripOfferBadges } from '../components/common/TripOfferBadges';
import { Footer } from '../components/landing/Footer';
import { Navbar } from '../components/landing/Navbar';
import { ServiceStatusDrawer } from '../components/landing/ServiceStatusDrawer';
import { WhatsAppFloat } from '../components/landing/WhatsAppFloat';
import { PriceTag } from '../components/common/PriceTag';
import { TrustBadges } from '../components/common/TrustBadges';
import { VibeBadges } from '../components/common/VibeBadges';
import { FaqAccordion } from '../components/landing/FaqAccordion';
import { BrochureDownload } from '../components/destinations/BrochureDownload';
import { SeasonClosedNotice } from '../components/destinations/SeasonClosedNotice';
import { WaitlistForm } from '../components/destinations/WaitlistForm';
import { PackageSelector } from '../components/destinations/PackageSelector';
import { GearRateCard } from '../components/destinations/GearRateCard';
import { TripPackingList } from '../components/destinations/TripPackingList';
import { TrekActionBar } from '../components/destinations/TrekActionBar';
import { ElevationProfileChart } from '../components/destinations/ElevationProfileChart';
import { ReadinessCheckWidget } from '../components/destinations/ReadinessCheckWidget';
import { TrailWeatherCard } from '../components/destinations/TrailWeatherCard';
import { AltitudeLandmarkScale } from '../components/destinations/AltitudeLandmarkScale';
import { TripQuestionsSection } from '../components/destinations/TripQuestionsSection';
import { TrekGallery } from '../components/destinations/TrekGallery';
import { MotionReveal } from '../components/motion/MotionReveal';
import { CostSplitterDrawer } from '../components/destinations/CostSplitterDrawer';
import { parseGearParam, parseTravellersParam } from '../utils/costSplit';
import type { GearQuantities } from '../utils/gear';
import {
  cheapestPackage,
  checkoutPath,
  findPackage,
  packagePriceLabels,
} from '../utils/tripPackages';
import { effectiveAdvanceInr } from '../utils/tripOffer';
import { buildItineraryShareMessage, whatsappShareUrl } from '../utils/itineraryShare';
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
import { LeadCapturePopup } from '../components/leads/LeadCapturePopup';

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
  const { hash, pathname } = useLocation();
  const navigate = useNavigate();
  // Date pills on the homepage link here with ?batch=<id> to open that departure.
  const requestedBatchId = searchParams.get('batch');
  // A shared group quote also carries package, travellers, gear and split=1.
  const requestedPackageId = searchParams.get('package');
  const requestedTravellers = searchParams.get('travellers');
  const requestedGear = searchParams.get('gear');
  const openSplitter = searchParams.get('split') === '1';

  const [siteSettings, setSiteSettings] = useState<SiteSettings | null>(null);
  const [faqs, setFaqs] = useState<Faq[]>([]);
  const [trip, setTrip] = useState<TripDetail | null>(null);
  const [serviceStatus, setServiceStatus] = useState<PublicServiceStatus>(INITIAL_STATUS);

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
  const [questions, setQuestions] = useState<TripQuestionPublic[]>([]);

  // Homepage cards link to /destinations/<slug>#itinerary: jump there once the trek renders.
  useEffect(() => {
    if (isLoading || !trip || hash !== '#itinerary') return;
    const target = document.getElementById('itinerary');
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    target?.scrollIntoView?.({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
  }, [isLoading, trip, hash]);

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

    async function loadTrek() {
      try {
        const [settingsData, tripData, statusData] = await Promise.all([
          fetchPublicSettings(controller.signal),
          fetchPublicTripDetail(slug, controller.signal).catch(async (err: unknown) => {
            if (err instanceof ApiError && err.status === 404) {
              const redirect = await resolvePublicRedirect(pathname, controller.signal);
              if (redirect && redirect.toPath && redirect.toPath !== pathname) {
                navigate(redirect.toPath, { replace: true });
                throw new DOMException('Redirected', 'AbortError');
              }
              setIsNotFound(true);
            }
            throw err;
          }),
          fetchPublicServiceStatus(controller.signal),
        ]);
        setSiteSettings(settingsData);
        setTrip(tripData);
        setServiceStatus(statusData);

        const requested = tripData.batches.find((batch) => batch.id === requestedBatchId);
        const firstAvailable =
          requested ??
          tripData.batches.find(canBookOnline) ??
          tripData.batches[0] ??
          null;
        setSelectedBatchId(firstAvailable ? firstAvailable.id : null);
        if (findPackage(tripData.packages, requestedPackageId)) {
          setSelectedPackageId(requestedPackageId);
        }
        const sharedTravellers = parseTravellersParam(requestedTravellers);
        if (sharedTravellers) setTravellers(sharedTravellers);
        setGearQuantities(parseGearParam(requestedGear, tripData.gearItems));
        if (openSplitter && settingsData.costSplitter?.enabled) setIsSplitterOpen(true);
        setExpandedDays(tripData.itinerary.length > 0 ? [tripData.itinerary[0].day] : []);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setTrip(null);
        setError(err instanceof Error ? err.message : 'Unable to load trek details.');
      } finally {
        // A StrictMode re-run aborts the first fetch; only the live request ends loading.
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadTrek();
    return () => controller.abort();
  }, [
    slug,
    pathname,
    navigate,
    reloadNonce,
    requestedBatchId,
    requestedPackageId,
    requestedTravellers,
    requestedGear,
    openSplitter,
  ]);

  // Community Q&A is supplementary: it fails quietly and never blocks the page.
  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    fetchPublicTripQuestions(slug, controller.signal)
      .then((data) => setQuestions(Array.isArray(data) ? data : []))
      .catch(() => setQuestions([]));
    return () => controller.abort();
  }, [slug]);

  // FAQs are supplementary: load them separately so a failure never blocks the trek page.
  useEffect(() => {
    const controller = new AbortController();
    fetchPublicFaqs(controller.signal)
      .then((data) => setFaqs(Array.isArray(data) ? data : []))
      .catch(() => setFaqs([]));
    return () => controller.abort();
  }, []);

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
  // Closed treks stay browsable for itinerary and SEO, but the API refuses new bookings.
  const isSeasonClosed = trip?.availabilityStatus === 'SEASONALLY_CLOSED';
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
  const specs: {
    key: string;
    icon: LucideIcon;
    label: string;
    value: ReactNode;
    testId?: string;
  }[] = trip
    ? [
        { key: 'duration', icon: Clock, label: 'Duration', value: trip.durationLabel },
        { key: 'difficulty', icon: Gauge, label: 'Difficulty', value: trip.difficulty },
        ...(trip.maxAltitudeM
          ? [
              {
                key: 'altitude',
                icon: Mountain,
                label: 'Max Altitude',
                value: formatAltitude(trip.maxAltitudeM),
                testId: 'trip-max-altitude',
              },
            ]
          : []),
        { key: 'region', icon: MapPin, label: 'Region', value: trip.locationSummary },
        {
          key: 'price',
          icon: Tag,
          label: 'Starting From',
          value: (
            <PriceTag
              price={startingPrice?.price ?? trip.priceFormatted}
              originalPrice={startingPrice?.originalPrice}
              className="flex items-baseline gap-gutter-xs"
            />
          ),
        },
      ]
    : [];
  // Per-seat price that applies to the current choice: the package price replaces batch prices.
  const activePrice = packagePrice
    ? packagePrice
    : selectedBatch
      ? {
          price: selectedBatch.priceFormatted,
          originalPrice: selectedBatch.originalPriceFormatted ?? null,
        }
      : startingPrice;

  // Per-seat price, reference price and advance for the current package / batch choice.
  const choiceUnitPriceInr =
    selectedPackage?.priceInr ?? selectedBatch?.priceInr ?? trip?.basePriceInr ?? 0;
  const choiceOriginalPriceInr = selectedPackage
    ? (selectedPackage.originalPriceInr ?? null)
    : selectedBatch
      ? (selectedBatch.originalPriceInr ?? null)
      : (trip?.originalPriceInr ?? null);
  const choiceAdvanceInr = trip
    ? effectiveAdvanceInr({ pkg: selectedPackage, batch: selectedBatch, trip }, choiceUnitPriceInr)
    : null;

  // Bilingual itinerary for WhatsApp, built only from CMS data for the current choice.
  const itineraryShareMessage = useMemo<string | null>(() => {
    if (!trip) return null;
    return buildItineraryShareMessage(trip, {
      siteTitle: siteSettings?.siteTitle,
      pkg: selectedPackage,
      batchDates: selectedBatch
        ? formatDateRange(selectedBatch.startDate, selectedBatch.endDate)
        : null,
      unitPriceInr: choiceUnitPriceInr,
      originalPriceInr: choiceOriginalPriceInr,
      advanceInr: choiceAdvanceInr,
      pageUrl: `${getPublicSiteUrl() ?? window.location.origin}/destinations/${trip.slug}`,
    });
  }, [
    trip,
    siteSettings,
    selectedPackage,
    selectedBatch,
    choiceUnitPriceInr,
    choiceOriginalPriceInr,
    choiceAdvanceInr,
  ]);

  const handleItineraryShare = async () => {
    if (!itineraryShareMessage) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(itineraryShareMessage);
      }
      setShareFeedback('Itinerary copied. Opening WhatsApp to share it.');
    } catch {
      setShareFeedback('Opening WhatsApp to share the itinerary.');
    }
  };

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
            className="max-w-5xl w-full mx-auto px-page-margin md:px-gutter-xl py-gutter-xl md:py-gutter-2xl flex flex-col gap-gutter-lg"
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
          <div className="max-w-3xl w-full mx-auto px-page-margin py-gutter-xl md:py-gutter-2xl">
            <div
              role="alert"
              className="rounded-xl border border-error/30 bg-error-container/40 p-gutter-lg sm:p-gutter-xl text-center flex flex-col items-center gap-gutter-md"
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
                  {itineraryShareMessage && (
                    <a
                      href={whatsappShareUrl(itineraryShareMessage)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => void handleItineraryShare()}
                      data-testid="itinerary-whatsapp-share"
                      className="min-h-[40px] px-gutter-md rounded-md border border-outline bg-surface text-on-surface font-label text-label-lg hover:bg-surface-container transition-colors inline-flex items-center gap-gutter-xs"
                    >
                      <WhatsAppIcon className="w-4 h-4" />
                      <span>
                        {trip.malayalamSummary?.trim()
                          ? 'Share Itinerary on WhatsApp (EN / മലയാളം)'
                          : 'Share Itinerary on WhatsApp'}
                      </span>
                    </a>
                  )}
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

            <div className="max-w-5xl w-full mx-auto px-page-margin md:px-gutter-xl py-gutter-xl flex flex-col gap-gutter-xl md:gap-gutter-2xl">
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
                <VibeBadges badges={trip.vibeBadges} label={`${trip.title} highlights`} />
              </header>

              <TrekGallery photos={gallery} tripTitle={trip.title} />

              <MotionReveal>
                <dl
                  aria-label="Quick trek specs"
                  className="grid grid-cols-2 gap-gutter-sm md:flex md:gap-0 md:divide-x md:divide-stone-200 md:rounded-2xl md:border md:border-stone-200/70 md:bg-surface-container-lowest md:shadow-card"
                >
                  {specs.map(({ key, icon: Icon, label, value, testId }) => (
                    <div
                      key={key}
                      className={`flex items-center gap-gutter-md rounded-2xl border border-stone-200/70 bg-surface-container-lowest p-gutter-md md:flex-1 md:rounded-none md:border-0 md:bg-transparent md:px-gutter-lg md:py-gutter-lg ${
                        key === 'price' ? 'col-span-2 md:col-span-1' : ''
                      }`}
                    >
                      <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-container/60 text-primary">
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <div className="flex min-w-0 flex-col">
                        <dt className="font-label text-label-sm uppercase tracking-[0.12em] text-on-surface-variant">
                          {label}
                        </dt>
                        <dd data-testid={testId} className="font-title text-title-md text-on-surface tabular-nums">
                          {value}
                        </dd>
                      </div>
                    </div>
                  ))}
                </dl>
              </MotionReveal>

              <TrustBadges badges={siteSettings?.trustBadges} />

              <TripOfferBadges
                groupDiscountLabel={trip.groupDiscountLabel}
                advanceInr={choiceAdvanceInr}
              />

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

              {isSeasonClosed ? (
                <SeasonClosedNotice
                  tripSlug={trip.slug}
                  tripTitle={trip.title}
                  reopensLabel={trip.reopensLabel}
                  seasonalNotice={trip.seasonalNotice}
                />
              ) : (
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
                  <div className="p-3.5 sm:p-gutter-lg rounded-lg border border-outline-variant bg-surface-container-low">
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
                      const isClosed = Boolean(batch.bookingClosed);

                      return (
                        <button
                          key={batch.id}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => setSelectedBatchId(batch.id)}
                          className={
                            isSelected
                              ? 'text-left p-3.5 sm:p-gutter-lg rounded-lg border-2 border-primary bg-primary-container/25 flex flex-col gap-gutter-sm transition-colors'
                              : 'text-left p-3.5 sm:p-gutter-lg rounded-lg border border-outline-variant bg-surface-container-low hover:border-secondary transition-colors flex flex-col gap-gutter-sm'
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
                          <span className="font-headline text-title-md text-on-surface">
                            {formatDateRange(batch.startDate, batch.endDate)}
                          </span>
                          <VibeBadges inline badges={batch.vibeBadges} label={`${batch.batchCode} highlights`} />
                          <div className="flex items-center justify-between gap-gutter-sm">
                            <span className="font-mono text-mono-sm text-secondary tabular-nums">
                              {isClosed
                                ? 'Bookings closed'
                                : isSoldOut
                                  ? 'Batch full'
                                  : `${batch.seatsLeft} seats left`}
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

                {whatsappHref && (
                  <div
                    aria-label="Ask about this trip on WhatsApp"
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
                    <a
                      href={whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] px-gutter-lg rounded-md bg-success text-on-success font-label text-label-lg inline-flex items-center justify-center"
                    >
                      Ask on WhatsApp
                    </a>
                  </div>
                )}

                {siteSettings?.costSplitter?.enabled && trip.batches.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setIsSplitterOpen(true)}
                    aria-haspopup="dialog"
                    className="self-start min-h-[44px] px-gutter-lg rounded-md border border-primary text-primary font-label text-label-lg hover:bg-primary-container transition-colors"
                  >
                    {siteSettings.costSplitter.openLabel}
                  </button>
                )}

                {selectedBatch && !selectedBatch.bookingClosed && selectedBatch.seatsLeft <= 0 && (
                  <div id="batch-waitlist" className="scroll-mt-24">
                    <WaitlistForm
                      key={selectedBatch.id}
                      batch={selectedBatch}
                      batchLabel={selectedBatch.batchCode}
                    />
                  </div>
                )}
              </section>
              )}

              <TrailWeatherCard
                key={`weather-${trip.slug}`}
                slug={trip.slug}
                config={siteSettings?.liveWeather}
                trailCondition={trip.trailCondition}
                trailStatusNote={trip.trailStatusNote}
                hasWeatherLocation={trip.hasWeatherLocation}
                animationPreset={siteSettings?.animationPreset}
              />

              {trip.showElevationProfile && <ElevationProfileChart itinerary={trip.itinerary} />}

              {trip.maxAltitudeM && siteSettings?.altitudeScale?.enabled ? (
                <AltitudeLandmarkScale
                  tripTitle={trip.title}
                  maxAltitudeM={trip.maxAltitudeM}
                  config={siteSettings.altitudeScale}
                />
              ) : null}

              <section
                id="itinerary"
                aria-labelledby="itinerary-heading"
                className="scroll-mt-24 flex flex-col gap-gutter-md"
              >
                <h2 id="itinerary-heading" className="font-display text-headline-lg text-on-surface tracking-tight">
                  Day-by-Day Itinerary
                </h2>

                {trip.itinerary.length === 0 ? (
                  <p className="font-body text-body-md text-on-surface-variant">
                    Detailed itinerary schedule will be shared upon batch confirmation.
                  </p>
                ) : (
                  <ol className="relative flex flex-col gap-gutter-md">
                    {trip.itinerary.map((item, index) => {
                      const isExpanded = expandedDays.includes(item.day);
                      const isLast = index === trip.itinerary.length - 1;
                      return (
                        <MotionReveal as="li" key={item.day} index={index} className="relative flex gap-gutter-md md:gap-gutter-lg">
                          {/* Trail line joining this milestone to the next one. */}
                          {!isLast && (
                            <span
                              aria-hidden="true"
                              className="absolute left-5 top-10 -bottom-gutter-md w-px -translate-x-1/2 bg-gradient-to-b from-primary/50 to-stone-300"
                            />
                          )}
                          <span
                            aria-hidden="true"
                            className={`relative z-10 flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-display text-title-md tabular-nums ring-4 ring-surface transition-colors ${
                              isExpanded ? 'bg-pine-gradient text-on-primary' : 'bg-surface-container-lowest text-primary border border-primary/40'
                            }`}
                          >
                            {item.day}
                          </span>
                          <article className="flex-1 min-w-0 rounded-2xl border border-stone-200/70 bg-surface-container-lowest shadow-card overflow-hidden">
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              onClick={() => toggleItineraryDay(item.day)}
                              className="w-full px-gutter-lg py-gutter-md flex items-center justify-between gap-gutter-md text-left hover:bg-surface-container-low transition-colors"
                            >
                              <div className="flex flex-col gap-0.5 min-w-0">
                                <span className="font-label text-label-sm uppercase tracking-[0.14em] text-accent-ink">
                                  Day {item.day}
                                </span>
                                <h3 className="font-display text-title-lg text-on-surface tracking-tight">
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
                                  className="px-gutter-lg pb-gutter-lg pt-gutter-xs border-t border-stone-200/70"
                                >
                                  <p className="font-body text-body-md text-on-surface-variant">
                                    {item.description}
                                  </p>
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </article>
                        </MotionReveal>
                      );
                    })}
                  </ol>
                )}
              </section>

              {(trip.inclusions.length > 0 || trip.exclusions.length > 0) && (
                <section
                  aria-label="Inclusions and exclusions"
                  className="grid grid-cols-1 md:grid-cols-2 gap-gutter-lg"
                >
                  <div className="p-3.5 sm:p-gutter-lg rounded-lg border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-md">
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

                  <div className="p-3.5 sm:p-gutter-lg rounded-lg border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-md">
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

              <ReadinessCheckWidget
                key={trip.slug}
                check={siteSettings?.readinessCheck}
                difficulty={trip.difficulty}
              />

              <TripPackingList groups={trip.packingList} />

              {trip.gearItems && trip.gearItems.length > 0 && (
                <GearRateCard items={trip.gearItems} />
              )}

              {(trip.pickupPoints.length > 0 || trip.reportingTimeLabel) && (
                <section aria-labelledby="pickups-heading" className="flex flex-col gap-gutter-md">
                  <h2 id="pickups-heading" className="font-headline text-headline-md text-on-surface">
                    Boarding &amp; Pickup Points
                  </h2>
                  {trip.reportingTimeLabel && (
                    <p
                      data-testid="reporting-time"
                      className="px-gutter-md py-gutter-sm rounded-md border border-champagne bg-surface-container-lowest font-body text-body-md text-on-surface"
                    >
                      <span className="font-label text-label-lg">Reporting time: </span>
                      {trip.reportingTimeLabel}
                    </p>
                  )}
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
                  className="flex flex-col gap-gutter-sm p-3.5 sm:p-gutter-lg rounded-lg border border-outline-variant bg-surface-container-low"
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

              <BrochureDownload
                slug={trip.slug}
                tripTitle={trip.title}
                featuredTemplate={siteSettings?.featuredBrochureTemplate}
                featuredBadgeLabel={siteSettings?.featuredBrochureBadgeLabel}
              />

              <TripQuestionsSection
                tripSlug={trip.slug}
                tripTitle={trip.title}
                questions={questions}
                copy={siteSettings?.sectionCopy}
              />

              <FaqAccordion faqs={faqs} idPrefix="trek-faq" />
            </div>

            {siteSettings?.costSplitter?.enabled && (
              <CostSplitterDrawer
                isOpen={isSplitterOpen}
                onClose={() => setIsSplitterOpen(false)}
                config={siteSettings.costSplitter}
                trip={trip}
                batch={selectedBatch}
                onBatchChange={setSelectedBatchId}
                packageId={selectedPackage?.id ?? null}
                onPackageChange={setSelectedPackageId}
                travellers={travellers}
                onTravellersChange={setTravellers}
                gear={gearQuantities}
                onGearChange={setGearQuantities}
                origin={getPublicSiteUrl() ?? window.location.origin}
              />
            )}

            <TrekActionBar
              contextLabel={
                isSeasonClosed
                  ? (trip.reopensLabel ?? 'Seasonally closed')
                  : [
                selectedPackage?.name,
                selectedBatch?.batchCode,
                selectedBatch
                  ? selectedBatch.bookingClosed
                    ? 'Bookings closed'
                    : selectedBatch.seatsLeft > 0
                      ? `${selectedBatch.seatsLeft} seats left`
                      : 'Batch full'
                  : 'No open dates',
              ]
                .filter(Boolean)
                .join(' · ')
              }
              price={activePrice?.price ?? trip.priceFormatted}
              originalPrice={activePrice?.originalPrice}
              action={
                isSeasonClosed
                  ? { kind: 'notify' }
                  : selectedBatch && selectedBatch.bookingClosed
                    ? { kind: 'browse' }
                    : selectedBatch && selectedBatch.seatsLeft > 0
                      ? {
                          kind: 'book',
                          href: checkoutPath(selectedBatch.id, selectedPackage?.id, travellers),
                        }
                      : selectedBatch
                        ? { kind: 'waitlist' }
                        : { kind: 'browse' }
              }
              whatsappHref={whatsappHref}
            />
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

      {/* The action bar carries WhatsApp on phones; the float sits above the bar on wider screens. */}
      <WhatsAppFloat whatsappUrl={whatsappHref} placementClassName="hidden md:inline-flex md:bottom-28" />
      <LeadCapturePopup settings={siteSettings} tripSlug={trip?.slug} />
    </div>
  );
}

