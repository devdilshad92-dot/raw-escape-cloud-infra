import { RouteMap } from '../components/destinations/RouteMap';
import { seatsLeftLabel } from '../utils/batchSeats';
import { motion, useMotionValue } from 'framer-motion';
import { Link as LinkIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowBackIcon, ShareIcon, WhatsAppIcon } from '../components/common/Icons';
import { TripOfferBadges } from '../components/common/TripOfferBadges';
import { TrustBadges } from '../components/common/TrustBadges';
import { VibeBadges } from '../components/common/VibeBadges';
import { AltitudeLandmarkScale } from '../components/destinations/AltitudeLandmarkScale';
import { RefundRulesList } from '../components/booking/RefundRulesList';
import { BrochureDownload } from '../components/destinations/BrochureDownload';
import { CostSplitterDrawer } from '../components/destinations/CostSplitterDrawer';
import { DesktopElevationStrip } from '../components/destinations/DesktopElevationStrip';
import { ElevationProfileChart } from '../components/destinations/ElevationProfileChart';
import { GearRateCard } from '../components/destinations/GearRateCard';
import { MobileDayIndicator } from '../components/destinations/MobileDayIndicator';
import { PackageSelector } from '../components/destinations/PackageSelector';
import { RecommendedTreks } from '../components/destinations/RecommendedTreks';
import { ReadinessCheckWidget } from '../components/destinations/ReadinessCheckWidget';
import { SeasonClosedNotice } from '../components/destinations/SeasonClosedNotice';
import { TrailWeatherCard } from '../components/destinations/TrailWeatherCard';
import { TrekActionBar, type TrekAction } from '../components/destinations/TrekActionBar';
import {
  TrekBookingPanel,
  type TrekBookingPanelProps,
} from '../components/destinations/TrekBookingPanel';
import { TrekBookingSheet } from '../components/destinations/TrekBookingSheet';
import { TrekDepartures } from '../components/destinations/TrekDepartures';
import { TrekGallery } from '../components/destinations/TrekGallery';
import { TrekInclusions } from '../components/destinations/TrekInclusions';
import { TrekItinerary } from '../components/destinations/TrekItinerary';
import { TrekPickupPoints } from '../components/destinations/TrekPickupPoints';
import { TrekQuickFacts } from '../components/destinations/TrekQuickFacts';
import { TrekSectionNav } from '../components/destinations/TrekSectionNav';
import { TripPackingList } from '../components/destinations/TripPackingList';
import { TripQuestionsSection } from '../components/destinations/TripQuestionsSection';
import { FaqAccordion } from '../components/landing/FaqAccordion';
import { Footer } from '../components/landing/Footer';
import { Navbar } from '../components/landing/Navbar';
import { ServiceStatusDrawer } from '../components/landing/ServiceStatusDrawer';
import { WhatsAppFloat } from '../components/landing/WhatsAppFloat';
import { LeadCapturePopup } from '../components/leads/LeadCapturePopup';
import { MotionReveal } from '../components/motion/MotionReveal';
import { Seo } from '../components/seo/Seo';
import { useJourneySync } from '../hooks/useJourneySync';
import { LG_UP, useMediaQuery } from '../hooks/useMediaQuery';
import { JOURNEY_EASE, useJourneyReducedMotion } from '../styles/journeyMotion';
import { usePriceQuote } from '../hooks/usePriceQuote';
import { recordRecentlyViewedTrip } from '../hooks/useRecentlyViewed';
import { useTrekBookingSelection } from '../hooks/useTrekBookingSelection';
import { useTrekSectionNavigation, type TrekSectionLink } from '../hooks/useTrekSectionNavigation';
import { ApiError } from '../services/apiError';
import { resolvePublicRedirect } from '../services/cmsDepthApi';
import {
  fetchPublicFaqs,
  fetchPublicServiceStatus,
  fetchPublicSettings,
  fetchPublicTripDetail,
  waitForAvailability,
  fetchPublicTripQuestions,
  fetchRefundRules,
} from '../services/landingApi';
import type {
  Faq,
  GalleryImage,
  PublicServiceStatus,
  SiteSettings,
  TripDetail,
  TripQuestionPublic,
} from '../types/landing';
import type { RefundRules } from '../types/bookingChanges';
import { groupCheckoutPath } from '../utils/costSplit';
import { gearSelections } from '../utils/gear';
import { buildItineraryShareMessage, whatsappShareUrl } from '../utils/itineraryShare';
import { getPublicSiteUrl } from '../utils/seo';
import { buildTouristTripJsonLd } from '../utils/structuredData';
import { travelNotesToShow } from '../utils/travelInfo';
import { buildTrekFacts } from '../utils/trekFacts';
import { formatDateRange } from '../utils/tripDates';
import { effectiveAdvanceInr } from '../utils/tripOffer';
import { cheapestPackage, packagePriceLabels } from '../utils/tripPackages';
import { buildTripEnquiryMessage, buildWhatsAppPrefillUrl } from '../utils/whatsappPrefill';

/** Seats and prices older than this are checked again when the visitor returns to the tab. */
const AVAILABILITY_MAX_AGE_MS = 15_000;
/** Fallback while live updates are not working: check seats and prices this often. */
const AVAILABILITY_POLL_MS = 20_000;

const HEADER_ACTION =
  'min-h-[44px] min-w-[44px] justify-center px-gutter-sm sm:px-gutter-md rounded-md border border-outline bg-surface text-on-surface font-label text-label-md hover:bg-surface-container transition-colors inline-flex items-center gap-gutter-xs';

const INITIAL_STATUS: PublicServiceStatus = {
  state: 'checking',
  summary: 'Checking service availability...',
  lastCheckedAt: null,
};

/**
 * Trek Details & Itinerary (/destinations/:slug) page rendering dynamic trip catalog data.
 */
export function TrekDetailPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const { pathname } = useLocation();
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
  const [refundRules, setRefundRules] = useState<RefundRules | null>(null);
  const [trip, setTrip] = useState<TripDetail | null>(null);
  const [serviceStatus, setServiceStatus] = useState<PublicServiceStatus>(INITIAL_STATUS);

  const selection = useTrekBookingSelection(trip);
  const { selectedBatch, selectedPackage, travellers, gear, initialise, reconcile } = selection;
  const [isSplitterOpen, setIsSplitterOpen] = useState<boolean>(false);
  const [isSheetOpen, setIsSheetOpen] = useState<boolean>(false);
  const isDesktop = useMediaQuery(LG_UP);
  const loadedAt = useRef<number>(0);
  const availabilityVersion = useRef<string | null>(null);
  const [seatsCheckedAt, setSeatsCheckedAt] = useState<number | null>(null);
  const [seatsCheckFailed, setSeatsCheckFailed] = useState<boolean>(false);
  const [seatsRefreshNonce, setSeatsRefreshNonce] = useState<number>(0);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [isNotFound, setIsNotFound] = useState<boolean>(false);
  const [isStatusDrawerOpen, setIsStatusDrawerOpen] = useState<boolean>(false);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [questions, setQuestions] = useState<TripQuestionPublic[]>([]);

  useEffect(() => {
    if (trip?.slug) recordRecentlyViewedTrip(trip.slug);
  }, [trip?.slug]);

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

        loadedAt.current = Date.now();
        availabilityVersion.current = tripData.availabilityVersion ?? null;
        setSeatsCheckedAt(loadedAt.current);
        setSeatsCheckFailed(false);
        initialise(tripData, {
          batchId: requestedBatchId,
          packageId: requestedPackageId,
          travellers: requestedTravellers,
          gear: requestedGear,
        });
        if (openSplitter && settingsData.costSplitter?.enabled) setIsSplitterOpen(true);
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
    initialise,
  ]);

  // Seats move while a visitor decides. The server answers as soon as something changes; a slower
  // check covers for it when that does not work.
  const loadedSlug = trip?.slug;
  useEffect(() => {
    if (!loadedSlug) return undefined;
    const controller = new AbortController();
    let isChecking = false;
    let isWatching = false;
    const markChecked = () => {
      loadedAt.current = Date.now();
      setSeatsCheckedAt(loadedAt.current);
      setSeatsCheckFailed(false);
    };
    const refreshAvailability = async (maxAgeMs: number) => {
      if (isChecking || document.visibilityState !== 'visible') return;
      if (Date.now() - loadedAt.current < maxAgeMs) return;
      isChecking = true;
      try {
        const next = await fetchPublicTripDetail(loadedSlug, controller.signal);
        if (controller.signal.aborted) return;
        markChecked();
        availabilityVersion.current = next.availabilityVersion ?? null;
        reconcile(next);
        // Keep the content objects, so the gallery and itinerary stay where the visitor left them.
        setTrip(
          (current) =>
            current && {
              ...next,
              galleryImages: current.galleryImages,
              itinerary: current.itinerary,
            },
        );
      } catch {
        // The page stays usable with what it has; checkout checks seats and price again.
        if (!controller.signal.aborted) setSeatsCheckFailed(true);
      } finally {
        isChecking = false;
      }
    };
    const watchSeats = async () => {
      if (isWatching) return;
      isWatching = true;
      try {
        while (!controller.signal.aborted && document.visibilityState === 'visible') {
          const since = availabilityVersion.current;
          if (!since) break;
          const { version } = await waitForAvailability(loadedSlug, since, controller.signal);
          if (controller.signal.aborted) break;
          if (version === since) {
            markChecked();
            continue;
          }
          await refreshAvailability(0);
          // Still the old version: the refresh failed or came from a cache. The timer tries again.
          if (availabilityVersion.current === since) break;
        }
      } catch {
        // Offline or busy: the timer below checks seats and starts this again.
      } finally {
        isWatching = false;
      }
    };
    const onReturn = () => {
      void refreshAvailability(AVAILABILITY_MAX_AGE_MS).then(watchSeats);
    };
    void (seatsRefreshNonce > 0 ? refreshAvailability(0) : Promise.resolve()).then(watchSeats);
    const timer = window.setInterval(onReturn, AVAILABILITY_POLL_MS);
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('online', onReturn);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('online', onReturn);
    };
  }, [loadedSlug, reconcile, seatsRefreshNonce]);

  // Community Q&A is supplementary: it fails quietly and never blocks the page.
  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    fetchPublicTripQuestions(slug, controller.signal)
      .then((data) => setQuestions(Array.isArray(data) ? data : []))
      .catch(() => setQuestions([]));
    return () => controller.abort();
  }, [slug]);

  // Keep the rules only for the trek they belong to. Checkout loads them again and asks for consent.
  useEffect(() => {
    setRefundRules(null);
    if (!slug) return;
    const controller = new AbortController();
    fetchRefundRules(slug, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setRefundRules(data?.rules ? data : null);
      })
      .catch(() => undefined);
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

  const galleryImages = trip?.galleryImages;
  const coverUrl = trip?.coverImageUrl;
  const coverAlt = trip?.coverImageAlt;
  const gallery = useMemo<GalleryImage[]>(() => {
    if (galleryImages && galleryImages.length > 0) return galleryImages;
    return coverUrl ? [{ url: coverUrl, alt: coverAlt ?? '' }] : [];
  }, [galleryImages, coverUrl, coverAlt]);

  const travelNotes = travelNotesToShow(trip?.howToReach);
  // Closed treks stay browsable for itinerary and SEO, but the API refuses new bookings.
  const isSeasonClosed = trip?.availabilityStatus === 'SEASONALLY_CLOSED';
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

  const copyLink = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(window.location.href);
      }
      setShareFeedback('Trek link copied to clipboard.');
    } catch {
      setShareFeedback('Ready to share from your browser address bar.');
    }
  };

  const canShareNatively = typeof navigator.share === 'function';
  const handleShare = async () => {
    if (!canShareNatively) return copyLink();
    try {
      await navigator.share({ title: trip?.title, url: window.location.href });
    } catch (err) {
      // Closing the share menu is not a failure.
      if (!(err instanceof DOMException && err.name === 'AbortError')) await copyLink();
    }
  };

  // More travellers than free seats: checkout would refuse the group, so say it here.
  const seatsShort =
    selectedBatch !== null &&
    !selectedBatch.bookingClosed &&
    selectedBatch.seatsLeft > 0 &&
    travellers > selectedBatch.seatsLeft;
  const bookingPaused = siteSettings?.onlineBookingEnabled === false ||
    siteSettings?.onlinePaymentsEnabled === false;
  const action: TrekAction = isSeasonClosed
    ? { kind: 'notify' }
    : !selectedBatch || selectedBatch.bookingClosed
      ? { kind: 'browse' }
      : selectedBatch.seatsLeft <= 0
        ? { kind: 'waitlist' }
        : bookingPaused
          ? {
              kind: 'options',
              label: 'Booking paused',
              message: siteSettings?.onlineBookingEnabled === false
                ? siteSettings.onlineBookingPausedMessage?.trim() || 'Online booking is paused.'
                : 'Online payments are paused.',
            }
        : seatsShort
          ? {
              kind: 'options',
              message: `Only ${selectedBatch.seatsLeft} ${selectedBatch.seatsLeft === 1 ? 'seat is' : 'seats are'} left on this date. Choose another date or fewer travellers.`,
            }
          : {
              kind: 'book',
              href: groupCheckoutPath(selectedBatch.id, {
                packageId: selectedPackage?.id,
                travellers,
                gear,
              }),
            };

  // Totals come only from the server, and only while a panel is there to show them.
  const wantsQuote = action.kind === 'book' && (isDesktop || isSheetOpen);
  const { quote, isLoading: isQuoteLoading } = usePriceQuote({
    batchId: selectedBatch?.id ?? null,
    seatCount: travellers,
    promoCode: null,
    packageId: selectedPackage?.id ?? null,
    gear: gearSelections(trip?.gearItems, gear),
    enabled: wantsQuote,
  });

  const splitterLabel = !bookingPaused && siteSettings?.costSplitter?.enabled ? siteSettings.costSplitter.openLabel : null;
  const openSplitterDrawer = () => {
    setIsSheetOpen(false);
    setIsSplitterOpen(true);
  };

  const hasOverview = Boolean(trip?.description || trip?.shortDescription);
  const hasWeather = Boolean(
    siteSettings?.liveWeather &&
      ((siteSettings.liveWeather.enabled && trip?.hasWeatherLocation) ||
        trip?.trailCondition ||
        trip?.trailStatusNote),
  );
  const hasElevation = Boolean(trip?.itinerary.some((day) => typeof day.altitudeFt === 'number'));
  // Links only for sections that are on the page, in page order.
  const hasCancellation = Boolean(trip?.cancellationPolicy) || refundRules !== null;
  const sections: TrekSectionLink[] = trip
    ? [
        { id: 'overview', label: 'Overview', show: hasOverview },
        { id: 'dates', label: 'Dates', show: true },
        { id: 'weather', label: 'Weather', show: hasWeather },
        { id: 'elevation', label: 'Elevation', show: hasElevation },
        { id: 'itinerary', label: 'Itinerary', show: true },
        {
          id: 'inclusions',
          label: 'Inclusions',
          show: trip.inclusions.length > 0 || trip.exclusions.length > 0,
        },
        {
          id: 'packing',
          label: 'Packing',
          show: Boolean(trip.packingList?.length || trip.gearItems?.length),
        },
        {
          id: 'pickup',
          label: 'Pickup',
          show:
            trip.pickupPoints.length > 0 || Boolean(trip.reportingTimeLabel) || travelNotes.length > 0,
        },
        { id: 'cancellation', label: 'Cancellation', show: hasCancellation },
        { id: 'questions', label: 'Questions', show: true },
        { id: 'faq', label: 'FAQ', show: faqs.length > 0 },
      ]
        .filter((section) => section.show)
        .map(({ id, label }) => ({ id, label }))
    : [];
  const activeSection = useTrekSectionNavigation(!isLoading && trip !== null, sections);
  const journeyItinerary = useMemo(() => trip?.itinerary ?? [], [trip?.itinerary]);
  const journeySync = useJourneySync(journeyItinerary, trip?.slug ?? '');
  const trailProgress = useMotionValue(0);
  const prefersReducedMotion = useJourneyReducedMotion();
  const [isInsideItinerary, setIsInsideItinerary] = useState(false);
  const [isElevationPastTop, setIsElevationPastTop] = useState(false);

  // Track when the user is reading inside #itinerary and when #elevation has scrolled off-screen.
  useEffect(() => {
    if (isLoading || !trip || typeof IntersectionObserver === 'undefined') {
      setIsInsideItinerary(false);
      setIsElevationPastTop(false);
      return undefined;
    }
    const itineraryEl = document.getElementById('itinerary');
    const elevationEl = document.getElementById('elevation');
    const observers: IntersectionObserver[] = [];

    if (itineraryEl) {
      const obs = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (entry) setIsInsideItinerary(entry.isIntersecting);
        },
        { rootMargin: '-120px 0px -30% 0px' },
      );
      obs.observe(itineraryEl);
      observers.push(obs);
    }

    if (elevationEl) {
      const obs = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (entry) {
            setIsElevationPastTop(!entry.isIntersecting && entry.boundingClientRect.bottom < 140);
          }
        },
        { rootMargin: '-140px 0px 0px 0px' },
      );
      obs.observe(elevationEl);
      observers.push(obs);
    }

    return () => observers.forEach((obs) => obs.disconnect());
  }, [isLoading, trip]);

  const panel: TrekBookingPanelProps | null = trip && {
    trip,
    selection,
    price: activePrice?.price ?? trip.priceFormatted,
    originalPrice: activePrice?.originalPrice,
    action,
    quote,
    isQuoteLoading,
    wantsQuote,
    whatsappHref,
    splitterLabel,
    onOpenSplitter: openSplitterDrawer,
    hasCancellationPolicy: hasCancellation,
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
            className="min-h-[100svh] max-w-5xl w-full mx-auto px-page-margin md:px-gutter-xl py-gutter-xl md:py-gutter-2xl flex flex-col gap-gutter-lg"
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
        ) : error || !trip || !panel ? (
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
              <div className="max-w-6xl mx-auto px-page-margin md:px-gutter-xl py-gutter-sm md:py-gutter-md flex items-center justify-between gap-gutter-sm">
                <Link
                  to="/destinations"
                  className="inline-flex min-h-[44px] items-center gap-gutter-xs font-label text-label-lg text-on-surface-variant hover:text-primary transition-colors"
                >
                  <ArrowBackIcon className="w-4 h-4 shrink-0" />
                  <span>All Destinations</span>
                </Link>

                <div className="flex shrink-0 items-center gap-gutter-sm">
                  <button
                    type="button"
                    onClick={() => void handleShare()}
                    aria-label="Share this trek"
                    className={HEADER_ACTION}
                  >
                    <ShareIcon className="w-4 h-4" />
                    <span className="hidden sm:inline">Share</span>
                  </button>
                  {canShareNatively && (
                    <button
                      type="button"
                      onClick={() => void copyLink()}
                      aria-label="Copy link"
                      className={HEADER_ACTION}
                    >
                      <LinkIcon className="w-4 h-4" aria-hidden="true" />
                      <span className="hidden sm:inline">Copy link</span>
                    </button>
                  )}
                  {itineraryShareMessage && (
                    <a
                      href={whatsappShareUrl(itineraryShareMessage)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => void handleItineraryShare()}
                      data-testid="itinerary-whatsapp-share"
                      className={HEADER_ACTION}
                    >
                      <WhatsAppIcon className="w-4 h-4" />
                      <span className="sr-only sm:not-sr-only">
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
                className="max-w-6xl w-full mx-auto px-page-margin md:px-gutter-xl pt-gutter-md"
              >
                <p className="px-gutter-md py-gutter-sm rounded-md bg-primary-container text-on-primary-container font-body text-body-sm">
                  {shareFeedback}
                </p>
              </div>
            )}

            <div className="max-w-6xl w-full mx-auto px-page-margin md:px-gutter-xl py-gutter-lg md:py-gutter-xl flex flex-col gap-gutter-lg md:gap-gutter-xl">
              <header className="flex flex-col gap-gutter-sm md:gap-gutter-md">
                <motion.div
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: prefersReducedMotion ? 0 : 0.35, ease: JOURNEY_EASE }}
                  className="flex flex-wrap items-center gap-gutter-xs"
                >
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
                </motion.div>
                <h1 className="font-headline text-headline-lg md:text-display-md text-on-surface text-balance">
                  {trip.title}
                </h1>
                <p className="font-body text-body-lg text-on-surface-variant">
                  {trip.locationSummary} • {trip.durationLabel}
                </p>
                <VibeBadges badges={trip.vibeBadges} label={`${trip.title} highlights`} />
              </header>

              <TrekGallery photos={gallery} tripTitle={trip.title} />

              <MotionReveal>
                <TrekQuickFacts
                  facts={buildTrekFacts(trip, startingPrice?.price ?? trip.priceFormatted)}
                  originalPrice={startingPrice?.originalPrice}
                />
              </MotionReveal>
            </div>

            <TrekSectionNav sections={sections} activeId={activeSection} />

            <MobileDayIndicator
              itinerary={trip.itinerary}
              activeDay={journeySync.activeDay}
              progress={trailProgress}
              isVisible={isInsideItinerary}
              onSelectDay={journeySync.navigateToDay}
            />

            <div className="max-w-6xl w-full mx-auto px-page-margin md:px-gutter-xl py-gutter-xl lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-gutter-xl">
              <div className="min-w-0 flex flex-col gap-gutter-xl md:gap-gutter-2xl">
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

                {hasOverview && (
                  <section
                    id="overview"
                    aria-labelledby="overview-heading"
                    className="scroll-mt-40 flex flex-col gap-gutter-sm"
                  >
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
                      onSelect={selection.selectPackage}
                      labelledBy="packages-heading"
                    />
                  </section>
                )}

                {isSeasonClosed ? (
                  <div id="dates" className="scroll-mt-40">
                    <SeasonClosedNotice
                      tripSlug={trip.slug}
                      tripTitle={trip.title}
                      reopensLabel={trip.reopensLabel}
                      seasonalNotice={trip.seasonalNotice}
                    />
                  </div>
                ) : (
                  <TrekDepartures
                    batches={trip.batches}
                    selectedBatch={selectedBatch}
                    onSelect={selection.selectBatch}
                    packagePrice={packagePrice}
                    notice={selection.notice}
                    travellers={travellers}
                    onTravellersChange={selection.setTravellers}
                    whatsappHref={whatsappHref}
                    splitterLabel={splitterLabel}
                    onOpenSplitter={openSplitterDrawer}
                    checkedAt={seatsCheckedAt}
                    checkFailed={seatsCheckFailed}
                    onCheckAgain={() => setSeatsRefreshNonce((nonce) => nonce + 1)}
                  />
                )}

                {hasWeather && (
                  <div id="weather" className="scroll-mt-40">
                    <TrailWeatherCard
                      key={`weather-${trip.slug}`}
                      slug={trip.slug}
                      config={siteSettings?.liveWeather}
                      trailCondition={trip.trailCondition}
                      trailStatusNote={trip.trailStatusNote}
                      hasWeatherLocation={trip.hasWeatherLocation}
                      animationPreset={siteSettings?.animationPreset}
                    />
                  </div>
                )}

                <ElevationProfileChart
                  id="elevation"
                  itinerary={trip.itinerary}
                  highlightedDay={journeySync.highlightedDay}
                  onHighlightDay={(day, source) =>
                    source === 'focus'
                      ? journeySync.setFocusedDay(day)
                      : journeySync.setHoveredDay(day)
                  }
                  onSelectDay={journeySync.navigateToDay}
                />

                {trip.maxAltitudeM && siteSettings?.altitudeScale?.enabled ? (
                  <AltitudeLandmarkScale
                    tripTitle={trip.title}
                    maxAltitudeM={trip.maxAltitudeM}
                    config={siteSettings.altitudeScale}
                  />
                ) : null}

                <div>
                  <DesktopElevationStrip
                    itinerary={trip.itinerary}
                    highlightedDay={journeySync.highlightedDay}
                    isVisible={hasElevation && isInsideItinerary && isElevationPastTop}
                    onSelectDay={journeySync.navigateToDay}
                  />
                  <RouteMap key={trip.slug} days={trip.itinerary} />
                  <TrekItinerary
                    key={`itinerary-${trip.slug}`}
                    itinerary={trip.itinerary}
                    expandedDays={journeySync.expandedDays}
                    onToggleDay={journeySync.toggleDay}
                    onExpandAll={journeySync.expandAll}
                    onCollapseAll={journeySync.collapseAll}
                    highlightedDay={journeySync.highlightedDay}
                    onActiveDayChange={journeySync.setActiveDay}
                    onHighlightDay={(day, source) =>
                      source === 'focus'
                        ? journeySync.setFocusedDay(day)
                        : journeySync.setHoveredDay(day)
                    }
                    progressMotionValue={trailProgress}
                    isNavigationLockedRef={journeySync.isNavigationLockedRef}
                  />
                </div>

                <TrekInclusions inclusions={trip.inclusions} exclusions={trip.exclusions} />

                <ReadinessCheckWidget
                  key={trip.slug}
                  check={siteSettings?.readinessCheck}
                  difficulty={trip.difficulty}
                />

                {Boolean(trip.packingList?.length || trip.gearItems?.length) && (
                  <div id="packing" className="scroll-mt-40 flex flex-col gap-gutter-xl md:gap-gutter-2xl">
                    <TripPackingList groups={trip.packingList} storageKey={trip.slug} />
                    {trip.gearItems && trip.gearItems.length > 0 && (
                      <GearRateCard items={trip.gearItems} />
                    )}
                  </div>
                )}

                <TrekPickupPoints
                  pickupPoints={trip.pickupPoints}
                  reportingTimeLabel={trip.reportingTimeLabel}
                  travelNotes={travelNotes}
                />

                {hasCancellation && (
                  <section
                    id="cancellation"
                    aria-labelledby="cancellation-policy-heading"
                    className="scroll-mt-40 flex flex-col gap-gutter-sm p-3.5 sm:p-gutter-lg rounded-lg border border-outline-variant bg-surface-container-low"
                  >
                    <h2
                      id="cancellation-policy-heading"
                      className="font-headline text-headline-sm text-on-surface"
                    >
                      Cancellation Policy
                    </h2>
                    {refundRules && <RefundRulesList rules={refundRules} />}
                    {trip.cancellationPolicy && (
                      <p className="font-body text-body-md text-on-surface-variant whitespace-pre-line">
                        {trip.cancellationPolicy}
                      </p>
                    )}
                  </section>
                )}

                <BrochureDownload
                  slug={trip.slug}
                  tripTitle={trip.title}
                  featuredTemplate={siteSettings?.featuredBrochureTemplate}
                  featuredBadgeLabel={siteSettings?.featuredBrochureBadgeLabel}
                  enabled={siteSettings?.brochureSectionEnabled}
                  pickerTemplates={siteSettings?.brochurePickerTemplates}
                  copy={siteSettings?.brochureSectionCopy}
                  presentation={siteSettings?.brochurePresentation}
                />

                <div id="questions" className="scroll-mt-40">
                  <TripQuestionsSection
                    tripSlug={trip.slug}
                    tripTitle={trip.title}
                    questions={questions}
                    copy={siteSettings?.sectionCopy}
                  />
                </div>

                {faqs.length > 0 && (
                  <div id="faq" className="scroll-mt-40">
                    <FaqAccordion faqs={faqs} idPrefix="trek-faq" />
                  </div>
                )}
              </div>

              {isDesktop && (
                <aside
                  aria-label="Booking summary"
                  data-testid="trek-booking-card"
                  className="sticky top-[164px] max-h-[calc(100dvh-180px)] overflow-y-auto rounded-2xl border border-outline-variant bg-surface-container-lowest p-gutter-lg shadow-card"
                >
                  <TrekBookingPanel {...panel} />
                </aside>
              )}
            </div>

            <RecommendedTreks key={trip.slug} currentSlug={trip.slug} />

            {!isDesktop && (
              <TrekBookingSheet
                isOpen={isSheetOpen}
                onClose={() => setIsSheetOpen(false)}
                panel={panel}
              />
            )}

            {siteSettings?.costSplitter?.enabled && (
              <CostSplitterDrawer
                isOpen={isSplitterOpen}
                onClose={() => setIsSplitterOpen(false)}
                config={siteSettings.costSplitter}
                trip={trip}
                batch={selectedBatch}
                onBatchChange={selection.selectBatch}
                packageId={selectedPackage?.id ?? null}
                onPackageChange={selection.selectPackage}
                travellers={travellers}
                onTravellersChange={selection.setTravellers}
                gear={gear}
                onGearChange={selection.setGear}
                origin={getPublicSiteUrl() ?? window.location.origin}
              />
            )}

            {!isDesktop && (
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
                              ? seatsLeftLabel(selectedBatch.seatsLeft)
                              : 'Batch full'
                          : 'No open dates',
                      ]
                        .filter(Boolean)
                        .join(' · ')
                }
                price={panel.price}
                originalPrice={panel.originalPrice}
                action={action}
                onOpenOptions={
                  isSeasonClosed || trip.batches.length === 0 ? undefined : () => setIsSheetOpen(true)
                }
                whatsappHref={whatsappHref}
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

      {/* Phones use the action bar and desktops the booking card; tablets get the float. */}
      <WhatsAppFloat
        whatsappUrl={whatsappHref}
        placementClassName="hidden md:inline-flex md:bottom-28 lg:hidden"
      />
      {/* On wide screens the right side belongs to the booking card. */}
      <LeadCapturePopup
        settings={siteSettings}
        tripSlug={trip?.slug}
        placementClassName="lg:right-auto lg:left-6"
        stripClassName="bottom-[calc(6rem+env(safe-area-inset-bottom))]"
      />
    </div>
  );
}

