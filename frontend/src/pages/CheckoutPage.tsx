import { ResumeHold } from '../components/checkout/ResumeHold';
import { forgetHold, readHold, rememberHold } from '../utils/checkoutHold';
import { seatsLeftLabel } from '../utils/batchSeats';
import { buildBookingLookupQuery } from '../utils/bookingLookup';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CheckoutSummaryCard } from '../components/checkout/CheckoutSummaryCard';
import { PaymentOptionSelector } from '../components/checkout/PaymentOptionSelector';
import { PromoCodeField } from '../components/checkout/PromoCodeField';
import { ReservationHoldTimer } from '../components/checkout/ReservationHoldTimer';
import { ArrowBackIcon } from '../components/common/Icons';
import { Footer } from '../components/landing/Footer';
import { Navbar } from '../components/landing/Navbar';
import { ServiceStatusDrawer } from '../components/landing/ServiceStatusDrawer';
import { WhatsAppFloat } from '../components/landing/WhatsAppFloat';
import { RefundRulesList } from '../components/booking/RefundRulesList';
import { PaymentHelpLink } from '../components/booking/PaymentHelpLink';
import { ApiError } from '../services/apiError';
import {
  cancelBookingReservation,
  createBookingReservation,
  createPaymentOrder,
  fetchBookingByReference,
  verifyRazorpayPayment,
} from '../services/bookingApi';
import {
  fetchPublicBatches,
  fetchPublicServiceStatus,
  fetchPublicSettings,
  fetchPublicTripDetail,
  fetchRefundRules,
} from '../services/landingApi';
import { openRazorpayCheckout } from '../services/razorpayCheckout';
import type { RefundRules } from '../types/bookingChanges';
import type { BookingReservation, PaymentOption, TravelerInput } from '../types/booking';
import type {
  BatchAvailability,
  PublicServiceStatus,
  SiteSettings,
  TripDetail,
} from '../types/landing';
import { Seo } from '../components/seo/Seo';
import { usePriceQuote } from '../hooks/usePriceQuote';
import {
  cheapestPackage,
  findPackage,
  formatInr,
  requestedSeats,
} from '../utils/tripPackages';
import { effectiveAdvanceInr } from '../utils/tripOffer';
import { GearAddonSelector } from '../components/checkout/GearAddonSelector';
import { parseGearParam } from '../utils/costSplit';
import { isValidPhone } from '../utils/departureHub';
import {
  addonsTotal,
  estimateGearAddons,
  gearSelections,
  type GearQuantities,
} from '../utils/gear';

type PaymentPhase =
  | 'idle'
  | 'creating_order'
  | 'checkout_open'
  | 'verifying'
  | 'pending_capture'
  | 'failed';

interface CoTravelerDraft {
  fullName: string;
  phone: string;
  age: string;
}

const INITIAL_STATUS: PublicServiceStatus = {
  state: 'checking',
  summary: 'Checking service availability...',
  lastCheckedAt: null,
};

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `re-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Seat Reservation and Razorpay Checkout (/book/:batchId) page.
 */
export function CheckoutPage() {
  const { batchId = '' } = useParams<{ batchId: string }>();
  return <BatchCheckout key={batchId} batchId={batchId} />;
}

function BatchCheckout({ batchId }: { batchId: string }) {
  const [savedHold, setSavedHold] = useState(() => readHold(batchId));
  useEffect(() => {
    if (!savedHold) return;
    const timeout = window.setTimeout(() => setSavedHold(null), Math.max(0, savedHold.expires - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [savedHold]);
  const [searchParams] = useSearchParams();
  const requestedPackageId = searchParams.get('package');
  const requestedSeatsParam = searchParams.get('seats');
  // Gear chosen in the trek-page cost splitter, as `itemId:MODE:qty,...`.
  const requestedGearParam = searchParams.get('gear');
  const navigate = useNavigate();

  const [siteSettings, setSiteSettings] = useState<SiteSettings | null>(null);
  const [trip, setTrip] = useState<TripDetail | null>(null);
  const [batch, setBatch] = useState<BatchAvailability | null>(null);
  const [serviceStatus, setServiceStatus] = useState<PublicServiceStatus>(INITIAL_STATUS);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [isStatusDrawerOpen, setIsStatusDrawerOpen] = useState<boolean>(false);

  // Reservation form state
  const [seatCount, setSeatCount] = useState<number>(1);
  const appliedSeatsParam = useRef(false);
  const [leadName, setLeadName] = useState<string>('');
  const [leadEmail, setLeadEmail] = useState<string>('');
  const [leadPhone, setLeadPhone] = useState<string>('');
  const [pickupPoint, setPickupPoint] = useState<string>('');
  const [emergencyName, setEmergencyName] = useState<string>('');
  const [emergencyPhone, setEmergencyPhone] = useState<string>('');
  const [emergencyRelationship, setEmergencyRelationship] = useState<string>('');
  const [coTravelers, setCoTravelers] = useState<CoTravelerDraft[]>([]);
  const [whatsappOptIn, setWhatsappOptIn] = useState<boolean>(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => generateIdempotencyKey());
  // One code box takes a promo code or a friend's squad code (`?ref=SQUAD-…` links prefill it).
  const [appliedPromo, setAppliedPromo] = useState<string | null>(
    () => searchParams.get('ref')?.trim().toUpperCase() || null,
  );
  const [packageId, setPackageId] = useState<string | null>(null);
  const [gearQuantities, setGearQuantities] = useState<GearQuantities>({});
  const [paymentOption, setPaymentOption] = useState<PaymentOption>('FULL');
  const [refundRules, setRefundRules] = useState<RefundRules | null>(null);
  const [rulesAccepted, setRulesAccepted] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  /** Input id of the field that failed validation, for aria-invalid and focus. */
  const [invalidFieldId, setInvalidFieldId] = useState<string | null>(null);
  const [isReserving, setIsReserving] = useState<boolean>(false);
  // Synchronous guard: `disabled` only applies after re-render, so rapid repeat submits
  // (double click, repeated Enter) could otherwise send duplicate reservation requests.
  const reserveInFlightRef = useRef<boolean>(false);

  // Active reservation + payment state
  const [reservation, setReservation] = useState<BookingReservation | null>(null);
  const [isHoldExpired, setIsHoldExpired] = useState<boolean>(false);
  const [isCancelling, setIsCancelling] = useState<boolean>(false);
  const [paymentPhase, setPaymentPhase] = useState<PaymentPhase>('idle');
  const [paymentMessage, setPaymentMessage] = useState<string | null>(null);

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
    setLoadError(null);

    async function loadBatchContext() {
      try {
        const [settingsData, batchesList, statusData] = await Promise.all([
          fetchPublicSettings(controller.signal),
          fetchPublicBatches({}, controller.signal),
          fetchPublicServiceStatus(controller.signal),
        ]);
        setSiteSettings(settingsData);
        setServiceStatus(statusData);

        const matchedCard = batchesList.find((item) => item.id === batchId);
        if (!matchedCard) {
          throw new Error('Selected departure batch was not found or is no longer open.');
        }

        const [tripDetail, refundData] = await Promise.all([
          fetchPublicTripDetail(matchedCard.tripSlug, controller.signal),
          fetchRefundRules(matchedCard.tripSlug, controller.signal).catch(() => null),
        ]);
        const matchedBatch = tripDetail.batches.find((item) => item.id === batchId);
        if (!matchedBatch) {
          throw new Error('Departure batch availability is no longer open for booking.');
        }

        setTrip(tripDetail);
        setRulesAccepted(false);
        // If this fails, the server still asks for consent before it holds a seat.
        setRefundRules(refundData?.rules ? refundData : null);
        setBatch(matchedBatch);
        // Start with the group size chosen on the trek page, within the seats left. Only
        // on first load: reloads after a released hold keep the traveller details typed in.
        if (!appliedSeatsParam.current) {
          appliedSeatsParam.current = true;
          const seats = requestedSeats(requestedSeatsParam, Math.min(matchedBatch.seatsLeft, 20));
          setSeatCount(seats);
          setCoTravelers(
            Array.from({ length: seats - 1 }, () => ({ fullName: '', phone: '', age: '' })),
          );
          setGearQuantities(parseGearParam(requestedGearParam, tripDetail.gearItems));
        }
        // Keep the package chosen on the trek page when it still exists, else the cheapest.
        setPackageId(
          (findPackage(tripDetail.packages, requestedPackageId) ??
            cheapestPackage(tripDetail.packages))?.id ?? null,
        );
        if (tripDetail.pickupPoints.length > 0) {
          const first = tripDetail.pickupPoints[0];
          setPickupPoint(`${first.name} • ${first.time}`);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setLoadError(err instanceof Error ? err.message : 'Unable to load batch checkout details.');
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadBatchContext();
    return () => controller.abort();
  }, [batchId, reloadNonce, requestedPackageId, requestedSeatsParam, requestedGearParam]);

  const selectedPackage = findPackage(trip?.packages, packageId);
  const packagePickup = selectedPackage?.pickupLocation?.trim() || null;
  const gear = useMemo(
    () => gearSelections(trip?.gearItems, gearQuantities),
    [trip, gearQuantities],
  );

  const { quote, isLoading: isQuoteLoading } = usePriceQuote({
    batchId: batch?.id ?? null,
    seatCount,
    promoCode: appliedPromo,
    packageId,
    gear,
    enabled: Boolean(batch) && !reservation,
  });
  // Server-priced lines once quoted; a local estimate until then.
  const gearLines = quote?.gearAddons ?? estimateGearAddons(trip?.gearItems, gear);
  const gearTotalInr = quote ? (quote.addonsTotalInr ?? 0) : addonsTotal(gearLines);
  const promoError = appliedPromo && quote?.promoError ? quote.promoError : null;

  // The deposit choice appears when the batch offers one, unless the live quote says the
  // deposit would not be below the discounted total.
  // A package's own deposit and price replace the batch's; the trip default comes last.
  const unitPriceInr = selectedPackage?.priceInr ?? batch?.priceInr ?? 0;
  const perSeatAdvanceInr = effectiveAdvanceInr(
    { pkg: selectedPackage, batch, trip },
    unitPriceInr,
  );
  // With a deposit, add-ons are charged up front alongside it.
  const advanceTotalInr = perSeatAdvanceInr
    ? quote
      ? (quote.advanceTotalInr ?? null)
      : perSeatAdvanceInr * seatCount < unitPriceInr * seatCount
        ? perSeatAdvanceInr * seatCount + gearTotalInr
        : null
    : null;
  const quoteTotalInr = quote ? quote.totalInr : unitPriceInr * seatCount + gearTotalInr;
  const effectivePaymentOption: PaymentOption =
    advanceTotalInr !== null ? paymentOption : 'FULL';

  const handlePaymentOptionChange = (option: PaymentOption) => {
    setPaymentOption(option);
    setIdempotencyKey(generateIdempotencyKey());
  };

  const handlePackageChange = (nextId: string) => {
    setPackageId(nextId);
    // The idempotency key is tied to the exact request, package included.
    setIdempotencyKey(generateIdempotencyKey());
  };

  const handleGearChange = (key: string, quantity: number) => {
    setGearQuantities((current) => ({ ...current, [key]: quantity }));
    setIdempotencyKey(generateIdempotencyKey());
  };

  const handleApplyPromo = (code: string) => {
    setAppliedPromo(code);
    // The server ties an idempotency key to the exact request, promo code included.
    setIdempotencyKey(generateIdempotencyKey());
  };

  const handleRemovePromo = () => {
    setAppliedPromo(null);
    setIdempotencyKey(generateIdempotencyKey());
  };

  const maxReservableSeats = useMemo(() => {
    if (!batch) {
      return 1;
    }
    return Math.max(1, Math.min(batch.seatsLeft, 20));
  }, [batch]);

  const handleSeatCountChange = (delta: number) => {
    if (!batch) {
      return;
    }
    const nextCount = Math.min(maxReservableSeats, Math.max(1, seatCount + delta));
    if (nextCount === seatCount) {
      return;
    }
    setSeatCount(nextCount);
    setIdempotencyKey(generateIdempotencyKey());
    setCoTravelers((prev) => {
      const needed = Math.max(0, nextCount - 1);
      if (prev.length === needed) return prev;
      if (prev.length > needed) return prev.slice(0, needed);
      const added = Array.from({ length: needed - prev.length }, () => ({
        fullName: '',
        phone: '',
        age: '',
      }));
      return [...prev, ...added];
    });
  };

  const handleCoTravelerChange = (index: number, field: keyof CoTravelerDraft, value: string) => {
    setCoTravelers((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [field]: value } : item)),
    );
  };

  const handleReserveSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!batch || reserveInFlightRef.current) {
      return;
    }

    const trimmedName = leadName.trim();
    const trimmedEmail = leadEmail.trim().toLowerCase();
    const trimmedPhone = leadPhone.trim();

    const failField = (fieldId: string, message: string) => {
      setFormError(message);
      setInvalidFieldId(fieldId);
      document.getElementById(fieldId)?.focus();
    };

    if (trimmedName.length < 2) {
      failField(
        'checkout-lead-name',
        'Please enter the lead traveler full name (at least 2 characters).',
      );
      return;
    }
    if (!trimmedEmail.includes('@') || !trimmedEmail.includes('.')) {
      failField('checkout-lead-email', 'Please enter a valid email address for booking confirmation.');
      return;
    }
    if (trimmedPhone.length < 7) {
      failField('checkout-lead-phone', 'Please enter a valid phone number.');
      return;
    }

    for (let i = 0; i < coTravelers.length; i += 1) {
      if (coTravelers[i].fullName.trim().length < 2) {
        failField(`checkout-participant-${i}`, `Please enter full name for Participant ${i + 2}.`);
        return;
      }
      if (coTravelers[i].phone.replace(/[^\d]/g, '').length < 7) {
        failField(
          `checkout-participant-phone-${i}`,
          `Please enter a valid phone number for Participant ${i + 2}.`,
        );
        return;
      }
    }

    if (emergencyName.trim().length < 2) {
      failField('checkout-emergency-name', 'Please enter an emergency contact name.');
      return;
    }
    if (!isValidPhone(emergencyPhone)) {
      failField(
        'checkout-emergency-phone',
        'Please enter a valid phone number for the emergency contact.',
      );
      return;
    }
    if (emergencyRelationship.trim().length < 2) {
      failField(
        'checkout-emergency-relationship',
        'Please enter how the emergency contact is related to the lead traveler.',
      );
      return;
    }

    if (refundRules && !rulesAccepted) {
      failField('checkout-refund-rules', 'Please accept the refund rules to continue.');
      return;
    }

    const travelers: TravelerInput[] = [
      {
        fullName: trimmedName,
        phone: trimmedPhone,
        emergencyContactName: emergencyName.trim(),
        emergencyContactPhone: emergencyPhone.trim(),
        emergencyContactRelationship: emergencyRelationship.trim(),
      },
      ...coTravelers.map((co) => {
        const parsedAge = co.age.trim() ? Number(co.age.trim()) : null;
        return {
          fullName: co.fullName.trim(),
          phone: co.phone.trim(),
          age: parsedAge && !Number.isNaN(parsedAge) ? parsedAge : null,
        };
      }),
    ];

    setFormError(null);
    setInvalidFieldId(null);
    reserveInFlightRef.current = true;
    setIsReserving(true);
    setIsHoldExpired(false);
    setPaymentPhase('idle');
    setPaymentMessage(null);

    try {
      const created = await createBookingReservation(
        {
          batchId: batch.id,
          seatCount,
          leadName: trimmedName,
          leadEmail: trimmedEmail,
          leadPhone: trimmedPhone,
          // A package with its own pickup decides the boarding point (the server enforces it).
          pickupPoint: packagePickup ?? (pickupPoint.trim() || null),
          whatsappOptIn,
          travelers,
          idempotencyKey,
          // Skip a code the live quote already rejected; the server re-checks any code sent.
          promoCode: appliedPromo && !promoError ? appliedPromo : null,
          paymentOption: effectivePaymentOption,
          packageId,
          gear,
          acceptedPolicyId: refundRules && rulesAccepted ? refundRules.policyId : null,
        },
        idempotencyKey,
      );

      rememberHold(created);
      setReservation(created);
      if (created.status === 'CONFIRMED') {
        navigate(`/booking/${created.publicReference}${buildBookingLookupQuery(created)}`, {
          state: { booking: created },
        });
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'refund_policy_not_accepted' && trip) {
        // The rules changed or never loaded: show the current ones and ask again.
        setRulesAccepted(false);
        const latest = await fetchRefundRules(trip.slug).catch(() => null);
        setRefundRules(latest);
      }
      setFormError(err instanceof Error ? err.message : 'Unable to lock seats. Please retry.');
    } finally {
      reserveInFlightRef.current = false;
      setIsReserving(false);
    }
  };

  const handleHoldExpired = useCallback(() => {
    setIsHoldExpired(true);
    setReservation((current) => (current ? { ...current, status: 'EXPIRED' } : null));
  }, []);

  const handleResetExpiredHold = () => {
    setReservation(null);
    setIsHoldExpired(false);
    setPaymentPhase('idle');
    setPaymentMessage(null);
    setIdempotencyKey(generateIdempotencyKey());
    setReloadNonce((n) => n + 1);
  };

  const handleCancelHold = async () => {
    if (!reservation) {
      return;
    }
    setIsCancelling(true);
    setPaymentMessage(null);
    try {
      await cancelBookingReservation(
        reservation.publicReference,
        { email: reservation.leadEmail, token: reservation.lookupToken },
        'Traveler cancelled unpaid hold during checkout.',
      );
      forgetHold(reservation);
      setReservation(null);
      setIsHoldExpired(false);
      setPaymentPhase('idle');
      setIdempotencyKey(generateIdempotencyKey());
      setReloadNonce((n) => n + 1);
    } catch (err) {
      setPaymentMessage(
        err instanceof Error ? err.message : 'Unable to cancel reservation hold.',
      );
    } finally {
      setIsCancelling(false);
    }
  };

  const handleRefreshReservationStatus = async () => {
    if (!reservation) {
      return;
    }
    setPaymentPhase('verifying');
    setPaymentMessage('Checking verified booking status...');
    try {
      const refreshed = await fetchBookingByReference(reservation.publicReference, {
        email: reservation.leadEmail,
        token: reservation.lookupToken,
      });
      setReservation(refreshed);
      if (refreshed.status === 'CONFIRMED') {
        forgetHold(refreshed);
        navigate(`/booking/${refreshed.publicReference}${buildBookingLookupQuery(refreshed)}`, {
          state: { booking: refreshed },
        });
        return;
      }
      if (refreshed.status === 'EXPIRED') {
        setIsHoldExpired(true);
        setPaymentPhase('failed');
        setPaymentMessage('Seat reservation expired before payment capture.');
        return;
      }
      setPaymentPhase(refreshed.status === 'PAYMENT_PENDING' ? 'pending_capture' : 'idle');
      setPaymentMessage(`Current status: ${refreshed.status}`);
    } catch (err) {
      setPaymentPhase('failed');
      setPaymentMessage(
        err instanceof Error ? err.message : 'Unable to refresh booking status.',
      );
    }
  };

  const effectiveHoldExpired =
    isHoldExpired ||
    reservation?.status === 'EXPIRED' ||
    (reservation?.reservedUntil
      ? new Date(reservation.reservedUntil).getTime() <= Date.now()
      : false);

  const handleInitiatePayment = async () => {
    if (!reservation || !trip || effectiveHoldExpired) {
      return;
    }

    setPaymentPhase('creating_order');
    setPaymentMessage(null);
    const auth = { email: reservation.leadEmail, token: reservation.lookupToken };

    try {
      const order = await createPaymentOrder(reservation.publicReference, auth);
      setPaymentPhase('checkout_open');

      const opened = await openRazorpayCheckout(
        {
          key: order.keyId,
          amount: order.amountPaise,
          currency: order.currency,
          name: siteSettings?.siteTitle ?? 'Expedition Booking',
          description: `${trip.title} • ${reservation.batch.batchCode} (${reservation.seatCount} seats)`,
          order_id: order.orderId,
          prefill: {
            name: reservation.leadName,
            email: reservation.leadEmail,
            contact: reservation.leadPhone,
          },
          theme: {
            color: '#0B1F17',
          },
          handler: async (gatewayPayload) => {
            setPaymentPhase('verifying');
            setPaymentMessage('Verifying payment with server...');
            try {
              const verified = await verifyRazorpayPayment(
                {
                  bookingReference: reservation.publicReference,
                  razorpayOrderId: gatewayPayload.razorpay_order_id,
                  razorpayPaymentId: gatewayPayload.razorpay_payment_id,
                  razorpaySignature: gatewayPayload.razorpay_signature,
                },
                auth,
              );

              if (verified.bookingStatus === 'CONFIRMED') {
                forgetHold(reservation);
                let confirmedBooking = { ...reservation, status: 'CONFIRMED' };
                try {
                  confirmedBooking = await fetchBookingByReference(
                    reservation.publicReference,
                    auth,
                  );
                } catch {
                  // Fall back to confirmed local state if follow-up fetch fails transiently.
                }
                navigate(
                  `/booking/${reservation.publicReference}${buildBookingLookupQuery(reservation)}`,
                  { state: { booking: confirmedBooking } },
                );
                return;
              }

              if (verified.bookingStatus === 'PAYMENT_PENDING') {
                setPaymentPhase('pending_capture');
                setPaymentMessage(
                  'Payment received and awaiting gateway capture confirmation. Check status shortly without paying again.',
                );
                return;
              }

              setPaymentPhase('failed');
              setPaymentMessage(`Payment status: ${verified.paymentStatus}. Please retry.`);
            } catch (verifyErr) {
              setPaymentPhase('failed');
              setPaymentMessage(
                verifyErr instanceof Error
                  ? verifyErr.message
                  : 'Unable to verify payment signature with backend.',
              );
            }
          },
          modal: {
            ondismiss: () => {
              setPaymentPhase((prev) => (prev === 'checkout_open' ? 'idle' : prev));
            },
          },
        },
        (failureEvent) => {
          setPaymentPhase('failed');
          setPaymentMessage(
            failureEvent.error?.description ||
              'Payment could not be completed. You may retry safely before your hold expires.',
          );
        },
      );

      if (!opened) {
        setPaymentPhase('failed');
        setPaymentMessage(
          'Payment checkout couldn’t load. Your seats remain held until the timer ends. Check your connection and try again.',
        );
      }
    } catch (err) {
      setPaymentPhase('failed');
      setPaymentMessage(
        err instanceof Error ? err.message : 'Unable to initialize Razorpay order.',
      );
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      <Seo title="Reserve Seats" siteTitle={siteSettings?.siteTitle} noindex />
      <Navbar
        siteSettings={siteSettings}
        serviceStatus={serviceStatus}
        onOpenStatusDrawer={() => setIsStatusDrawerOpen(true)}
      />

      <main className="flex-1">
        {isLoading ? (
          <div
            aria-busy="true"
            aria-label="Loading checkout details"
            className="max-w-5xl mx-auto px-page-margin md:px-gutter-xl py-gutter-xl md:py-gutter-2xl grid grid-cols-1 md:grid-cols-12 gap-gutter-xl"
          >
            <div className="md:col-span-7 h-96 rounded-xl bg-surface-container-low border border-outline-variant animate-pulse" />
            <div className="md:col-span-5 h-64 rounded-xl bg-surface-container-low border border-outline-variant animate-pulse" />
          </div>
        ) : loadError || !trip || !batch ? (
          <div className="max-w-3xl mx-auto px-page-margin py-gutter-xl md:py-gutter-2xl">
            <div
              role="alert"
              className="rounded-xl border border-error/30 bg-error-container/40 p-gutter-lg sm:p-gutter-xl text-center flex flex-col items-center gap-gutter-md"
            >
              <h1 className="font-headline text-headline-md text-on-surface">
                Checkout unavailable
              </h1>
              <p className="font-body text-body-md text-on-surface-variant">
                {loadError ?? 'This batch is not currently available.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-gutter-sm">
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className="min-h-[44px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg"
                >
                  Retry
                </button>
                <Link
                  to="/destinations"
                  className="min-h-[44px] px-gutter-lg rounded-md border border-outline bg-surface text-on-surface font-label text-label-lg inline-flex items-center"
                >
                  Browse Destinations
                </Link>
              </div>
            </div>
          </div>
        ) : (
          <div className="max-w-5xl mx-auto px-page-margin md:px-gutter-xl py-gutter-xl flex flex-col gap-gutter-xl">
            <header className="flex flex-wrap items-center justify-between gap-4 border-b border-champagne/50 pb-5">
              <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-5">
                <Link
                  to={`/destinations/${trip.slug}`}
                  className="shrink-0 whitespace-nowrap inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full bg-surface-container-low border border-outline-variant text-on-surface hover:bg-surface-container transition-colors font-label text-label-md"
                >
                  <ArrowBackIcon className="w-4 h-4" />
                  <span>Back to Trek</span>
                </Link>
                <h1 className="font-headline text-headline-md text-on-surface">
                  Seat Reservation &amp; Checkout
                </h1>
              </div>

              <ReservationHoldTimer
                reservedUntil={reservation?.reservedUntil ?? null}
                status={reservation?.status ?? 'DRAFT'}
                onExpire={handleHoldExpired}
              />
            </header>

            {savedHold && !reservation ? (
              <ResumeHold
                reference={savedHold.reference}
                batchId={batchId}
                onDismiss={() => setSavedHold(null)}
                onResume={(booking) => {
                  setSavedHold(null);
                  if (booking.status === 'CONFIRMED') {
                    forgetHold(booking);
                    navigate(`/booking/${booking.publicReference}`, { state: { booking } });
                  } else if (['RESERVED', 'PAYMENT_PENDING'].includes(booking.status)) {
                    setReservation(booking);
                    setSeatCount(booking.seatCount);
                    setPaymentMessage('Your hold is active. Review the details below. If you already paid, check your reservation status before paying again.');
                  } else {
                    forgetHold(booking);
                    setReloadNonce((n) => n + 1);
                  }
                }}
              />
            ) : siteSettings &&
            (siteSettings.onlineBookingEnabled === false ||
              siteSettings.onlinePaymentsEnabled === false) &&
            !reservation ? (
              <div
                role="alert"
                className="rounded-xl border border-warning/40 bg-surface-container-low p-gutter-lg sm:p-gutter-xl text-center flex flex-col items-center gap-gutter-md"
              >
                <h2 className="font-headline text-title-lg text-on-surface">
                  Online booking is paused
                </h2>
                <p className="font-body text-body-md text-on-surface-variant max-w-xl">
                  {siteSettings.onlineBookingPausedMessage ||
                    'Online booking is paused for now. Please contact us to reserve your seats.'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-gutter-sm">
                  {siteSettings.whatsappUrl && (
                    <a
                      href={siteSettings.whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg inline-flex items-center"
                    >
                      Contact on WhatsApp
                    </a>
                  )}
                  <Link
                    to={`/destinations/${trip.slug}`}
                    className="min-h-[44px] px-gutter-lg rounded-md border border-outline-variant bg-surface-container-lowest text-on-surface font-label text-label-lg inline-flex items-center"
                  >
                    Back to trek
                  </Link>
                </div>
              </div>
            ) : batch.bookingClosed && !reservation ? (
              <div
                role="alert"
                className="rounded-xl border border-warning/40 bg-surface-container-low p-gutter-lg sm:p-gutter-xl text-center flex flex-col items-center gap-gutter-md"
              >
                <h2 className="font-headline text-title-lg text-on-surface">
                  Bookings closed
                </h2>
                <p className="font-body text-body-md text-on-surface-variant max-w-xl">
                  Online booking for this departure has closed. Message us on WhatsApp to check for
                  seats.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-gutter-sm">
                  {siteSettings?.whatsappUrl && (
                    <a
                      href={siteSettings.whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg inline-flex items-center"
                    >
                      Message on WhatsApp
                    </a>
                  )}
                  <Link
                    to={`/destinations/${trip.slug}`}
                    className="min-h-[44px] px-gutter-lg rounded-md border border-outline-variant bg-surface-container-lowest text-on-surface font-label text-label-lg inline-flex items-center"
                  >
                    View Other Dates
                  </Link>
                </div>
              </div>
            ) : batch.seatsLeft <= 0 && !reservation ? (
              <div
                role="alert"
                className="rounded-xl border border-warning/40 bg-surface-container-low p-gutter-lg sm:p-gutter-xl text-center flex flex-col items-center gap-gutter-md"
              >
                <h2 className="font-headline text-title-lg text-on-surface">
                  {batch.batchCode} is currently full
                </h2>
                <p className="font-body text-body-md text-on-surface-variant">
                  All seats in this departure are currently booked or held. Check other departure
                  dates on the trek page.
                </p>
                <Link
                  to={`/destinations/${trip.slug}`}
                  className="min-h-[44px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg inline-flex items-center"
                >
                  View Other Dates
                </Link>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-gutter-xl items-start">
                <div className="md:col-span-7 flex flex-col gap-gutter-xl">
                  {!reservation ? (
                    <form
                      onSubmit={handleReserveSubmit}
                      noValidate
                      className="flex flex-col gap-gutter-xl"
                    >
                      <section
                        aria-labelledby="traveler-details-heading"
                        className="p-3.5 sm:p-gutter-lg rounded-2xl bg-surface-container-lowest border border-stone-200/70 shadow-card flex flex-col gap-gutter-md"
                      >
                        <h2
                          id="traveler-details-heading"
                          className="font-headline text-title-lg text-on-surface"
                        >
                          Lead Traveler Details
                        </h2>

                        <label className="flex flex-col gap-gutter-xs">
                          <span className="font-label text-label-sm text-on-surface-variant">
                            Full Name
                          </span>
                          <input
                            type="text"
                            required
                            id="checkout-lead-name"
                            aria-invalid={invalidFieldId === 'checkout-lead-name'}
                            aria-describedby={invalidFieldId === 'checkout-lead-name' ? 'checkout-form-error' : undefined}
                            value={leadName}
                            onChange={(e) => setLeadName(e.target.value)}
                            placeholder="As on government ID"
                            className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface aria-[invalid=true]:border-error"
                          />
                        </label>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
                          <label className="flex flex-col gap-gutter-xs">
                            <span className="font-label text-label-sm text-on-surface-variant">
                              Email Address
                            </span>
                            <input
                              type="email"
                              required
                              id="checkout-lead-email"
                              aria-invalid={invalidFieldId === 'checkout-lead-email'}
                              aria-describedby={invalidFieldId === 'checkout-lead-email' ? 'checkout-form-error' : undefined}
                              value={leadEmail}
                              onChange={(e) => setLeadEmail(e.target.value)}
                              placeholder="you@example.com"
                              className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface aria-[invalid=true]:border-error"
                            />
                          </label>
                          <label className="flex flex-col gap-gutter-xs">
                            <span className="font-label text-label-sm text-on-surface-variant">
                              Phone / WhatsApp Number
                            </span>
                            <input
                              type="tel"
                              required
                              id="checkout-lead-phone"
                              aria-invalid={invalidFieldId === 'checkout-lead-phone'}
                              aria-describedby={invalidFieldId === 'checkout-lead-phone' ? 'checkout-form-error' : undefined}
                              value={leadPhone}
                              onChange={(e) => setLeadPhone(e.target.value)}
                              placeholder="+91 98450 00000"
                              className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-mono text-[16px] text-on-surface tabular-nums aria-[invalid=true]:border-error"
                            />
                          </label>
                        </div>

                        <label className="flex min-h-[44px] items-center gap-gutter-sm pt-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={whatsappOptIn}
                            onChange={(e) => setWhatsappOptIn(e.target.checked)}
                            className="h-4 w-4 shrink-0 rounded border-outline accent-primary"
                          />
                          <span className="font-body text-body-sm text-on-surface-variant">
                            Send booking confirmations and boarding reminders to my WhatsApp number.
                          </span>
                        </label>
                      </section>

                      <section
                        aria-labelledby="group-pickup-heading"
                        className="p-3.5 sm:p-gutter-lg rounded-2xl bg-surface-container-lowest border border-stone-200/70 shadow-card flex flex-col gap-gutter-md"
                      >
                        <h2
                          id="group-pickup-heading"
                          className="font-headline text-title-lg text-on-surface"
                        >
                          Group Size &amp; Pickup
                        </h2>

                        <div className="flex items-center justify-between gap-gutter-md p-gutter-md rounded-md bg-surface border border-outline-variant">
                          <div className="flex flex-col">
                            <span className="font-label text-label-lg text-on-surface">
                              Seats to Reserve
                            </span>
                            <span className="font-mono text-mono-sm text-secondary tabular-nums">
                              {seatsLeftLabel(batch.seatsLeft)} in {batch.batchCode}
                            </span>
                          </div>
                          <div className="flex items-center gap-gutter-sm">
                            <button
                              type="button"
                              aria-label="Decrease group size"
                              disabled={seatCount <= 1}
                              onClick={() => handleSeatCountChange(-1)}
                              className="inline-flex items-center justify-center w-10 h-10 rounded-md bg-surface-container-low border border-outline-variant text-on-surface hover:bg-surface-container disabled:opacity-40"
                            >
                              −
                            </button>
                            <span
                              data-testid="group-size-display"
                              className="w-8 text-center font-mono text-title-md text-on-surface tabular-nums"
                            >
                              {seatCount}
                            </span>
                            <button
                              type="button"
                              aria-label="Increase group size"
                              disabled={seatCount >= maxReservableSeats}
                              onClick={() => handleSeatCountChange(1)}
                              className="inline-flex items-center justify-center w-10 h-10 rounded-md bg-surface-container-low border border-outline-variant text-on-surface hover:bg-surface-container disabled:opacity-40"
                            >
                              +
                            </button>
                          </div>
                        </div>

                        {/* The box takes promo and squad codes, so it goes only when both are off. */}
                        {(siteSettings?.promoCodesEnabled !== false ||
                          siteSettings.enableSquadReferrals ||
                          appliedPromo) && (
                          <PromoCodeField
                            appliedCode={appliedPromo}
                            discountFormatted={
                              quote && quote.promoDiscountInr + (quote.referralDiscountInr ?? 0) > 0
                                ? `₹${(
                                    quote.promoDiscountInr + (quote.referralDiscountInr ?? 0)
                                  ).toLocaleString('en-IN')}`
                                : null
                            }
                            error={promoError}
                            isChecking={isQuoteLoading}
                            disabled={isReserving}
                            onApply={handleApplyPromo}
                            onRemove={handleRemovePromo}
                          />
                        )}

                        {advanceTotalInr !== null && (
                          <PaymentOptionSelector
                            value={effectivePaymentOption}
                            totalInr={quoteTotalInr}
                            advanceTotalInr={advanceTotalInr}
                            disabled={isReserving}
                            onChange={handlePaymentOptionChange}
                          />
                        )}

                        {trip.packages && trip.packages.length > 0 && (
                          <label className="flex flex-col gap-gutter-xs">
                            <span className="font-label text-label-sm text-on-surface-variant">
                              Package
                            </span>
                            <select
                              value={packageId ?? ''}
                              disabled={isReserving}
                              onChange={(e) => handlePackageChange(e.target.value)}
                              className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface"
                            >
                              {trip.packages.map((item) => (
                                <option key={item.id} value={item.id}>
                                  {item.name} — {formatInr(item.priceInr)} per seat
                                  {item.pickupLocation ? ` (pickup: ${item.pickupLocation})` : ''}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}

                        {trip.gearItems && trip.gearItems.length > 0 && (
                          <GearAddonSelector
                            items={trip.gearItems}
                            quantities={gearQuantities}
                            disabled={isReserving}
                            onChange={handleGearChange}
                          />
                        )}

                        {packagePickup ? (
                          <div className="flex flex-col gap-gutter-xs">
                            <span className="font-label text-label-sm text-on-surface-variant">
                              Pickup Point
                            </span>
                            <p
                              data-testid="checkout-package-pickup"
                              className="font-body text-body-md text-on-surface"
                            >
                              {packagePickup}{' '}
                              <span className="text-on-surface-variant">
                                (set by the {selectedPackage?.name} package)
                              </span>
                            </p>
                          </div>
                        ) : trip.pickupPoints.length > 0 && (
                          <label className="flex flex-col gap-gutter-xs">
                            <span className="font-label text-label-sm text-on-surface-variant">
                              Pickup Point
                            </span>
                            <select
                              value={pickupPoint}
                              onChange={(e) => setPickupPoint(e.target.value)}
                              className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface"
                            >
                              {trip.pickupPoints.map((point) => {
                                const optionValue = `${point.name} • ${point.time}`;
                                return (
                                  <option key={optionValue} value={optionValue}>
                                    {point.name} ({point.time})
                                    {point.location ? ` — ${point.location}` : ''}
                                  </option>
                                );
                              })}
                            </select>
                          </label>
                        )}

                        {coTravelers.length > 0 && (
                          <div className="flex flex-col gap-3 pt-gutter-xs border-t border-outline-variant">
                            <div>
                              <h3 className="font-label text-label-lg text-on-surface">
                                Co-Traveler Details
                              </h3>
                              <p className="font-body text-xs text-on-surface-variant">
                                Required for forest check-post permits &amp; group boarding
                              </p>
                            </div>

                            <div className="grid grid-cols-1 gap-3">
                              {coTravelers.map((traveler, index) => (
                                <div
                                  key={index}
                                  className="grid grid-cols-1 gap-3 rounded-xl border border-stone-200/80 bg-surface p-3.5"
                                >
                                  <p className="font-label text-xs font-semibold uppercase tracking-wider text-[#1E4635]">
                                    Co-Traveler {index + 2}
                                  </p>
                                  <label className="flex flex-col gap-1">
                                    <span className="font-label text-label-sm text-on-surface-variant">
                                      Participant {index + 2} Full Name
                                    </span>
                                    <input
                                      type="text"
                                      required
                                      id={`checkout-participant-${index}`}
                                      aria-invalid={invalidFieldId === `checkout-participant-${index}`}
                                      aria-describedby={
                                        invalidFieldId === `checkout-participant-${index}`
                                          ? 'checkout-form-error'
                                          : undefined
                                      }
                                      value={traveler.fullName}
                                      onChange={(e) =>
                                        handleCoTravelerChange(index, 'fullName', e.target.value)
                                      }
                                      placeholder={`Participant ${index + 2} name`}
                                      className="w-full min-h-[44px] rounded-lg border border-outline-variant bg-surface px-3.5 font-body text-[16px] text-on-surface aria-[invalid=true]:border-error"
                                    />
                                  </label>
                                  <label className="flex flex-col gap-1">
                                    <span className="font-label text-label-sm text-on-surface-variant">
                                      Participant {index + 2} Phone Number
                                    </span>
                                    <input
                                      type="tel"
                                      required
                                      id={`checkout-participant-phone-${index}`}
                                      aria-invalid={
                                        invalidFieldId === `checkout-participant-phone-${index}`
                                      }
                                      aria-describedby={
                                        invalidFieldId === `checkout-participant-phone-${index}`
                                          ? 'checkout-form-error'
                                          : undefined
                                      }
                                      value={traveler.phone}
                                      onChange={(e) =>
                                        handleCoTravelerChange(index, 'phone', e.target.value)
                                      }
                                      placeholder={`Participant ${index + 2} phone`}
                                      className="w-full min-h-[44px] rounded-lg border border-outline-variant bg-surface px-3.5 font-mono text-[16px] text-on-surface tabular-nums aria-[invalid=true]:border-error"
                                    />
                                  </label>
                                  <label className="flex flex-col gap-1">
                                    <span className="font-label text-label-sm text-on-surface-variant">
                                      Age (Optional)
                                    </span>
                                    <input
                                      type="number"
                                      inputMode="numeric"
                                      min={1}
                                      max={120}
                                      value={traveler.age}
                                      onChange={(e) =>
                                        handleCoTravelerChange(index, 'age', e.target.value)
                                      }
                                      placeholder="e.g. 26"
                                      className="w-full min-h-[44px] rounded-lg border border-outline-variant bg-surface px-3.5 font-mono text-[16px] text-on-surface"
                                    />
                                  </label>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </section>

                      <section
                        aria-labelledby="emergency-heading"
                        className="p-3.5 sm:p-gutter-lg rounded-2xl bg-surface-container-lowest border border-stone-200/70 shadow-card flex flex-col gap-gutter-md"
                      >
                        <h2
                          id="emergency-heading"
                          className="font-headline text-title-lg text-on-surface"
                        >
                          Emergency Contact
                        </h2>
                        <p className="-mt-2 font-body text-body-md text-on-surface-variant">
                          Someone we can call for the lead traveler, who is not on this trek.
                          {coTravelers.length > 0 &&
                            ' Add contacts for the others on your booking page after payment.'}
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
                          <label className="flex flex-col gap-gutter-xs">
                            <span className="font-label text-label-sm text-on-surface-variant">
                              Contact Name *
                            </span>
                            <input
                              id="checkout-emergency-name"
                              required
                              maxLength={150}
                              aria-invalid={invalidFieldId === 'checkout-emergency-name'}
                              type="text"
                              value={emergencyName}
                              onChange={(e) => setEmergencyName(e.target.value)}
                              className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-[16px] text-on-surface"
                            />
                          </label>
                          <label className="flex flex-col gap-gutter-xs">
                            <span className="font-label text-label-sm text-on-surface-variant">
                              Emergency Phone *
                            </span>
                            <input
                              id="checkout-emergency-phone"
                              required
                              maxLength={32}
                              aria-invalid={invalidFieldId === 'checkout-emergency-phone'}
                              type="tel"
                              value={emergencyPhone}
                              onChange={(e) => setEmergencyPhone(e.target.value)}
                              className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-mono text-[16px] text-on-surface tabular-nums"
                            />
                          </label>
                          <label className="flex flex-col gap-gutter-xs">
                            <span className="font-label text-label-sm text-on-surface-variant">
                              Relationship *
                            </span>
                            <input
                              type="text"
                              id="checkout-emergency-relationship"
                              required
                              maxLength={40}
                              aria-invalid={invalidFieldId === 'checkout-emergency-relationship'}
                              placeholder="e.g. Mother, friend"
                              value={emergencyRelationship}
                              onChange={(e) => setEmergencyRelationship(e.target.value)}
                              className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-[16px] text-on-surface"
                            />
                          </label>
                        </div>
                      </section>

                      {refundRules && (
                        <section
                          aria-labelledby="checkout-rules-heading"
                          className="p-3.5 sm:p-gutter-lg rounded-2xl bg-surface-container-lowest border border-stone-200/70 shadow-card flex flex-col gap-gutter-sm"
                        >
                          <h2
                            id="checkout-rules-heading"
                            className="font-headline text-title-lg text-on-surface"
                          >
                            If you cancel
                          </h2>
                          <RefundRulesList rules={refundRules} />
                          <label className="flex min-h-[44px] items-center gap-gutter-sm cursor-pointer">
                            <input
                              id="checkout-refund-rules"
                              type="checkbox"
                              checked={rulesAccepted}
                              aria-invalid={invalidFieldId === 'checkout-refund-rules'}
                              aria-describedby={
                                invalidFieldId === 'checkout-refund-rules'
                                  ? 'checkout-form-error'
                                  : undefined
                              }
                              onChange={(e) => setRulesAccepted(e.target.checked)}
                              className="h-5 w-5 shrink-0 rounded border-outline accent-primary"
                            />
                            <span className="font-body text-body-md text-on-surface">
                              I accept these refund rules.
                            </span>
                          </label>
                        </section>
                      )}

                      {formError && (
                        <div
                          id="checkout-form-error"
                          role="alert"
                          className="p-gutter-md rounded-md border border-error/40 bg-error-container/40 font-body text-body-md text-error"
                        >
                          {formError}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={isReserving}
                        className="w-full min-h-[48px] px-gutter-xl rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-primary/90 disabled:opacity-60 transition-colors"
                      >
                        {isReserving
                          ? 'Holding Seats...'
                          : 'Reserve Seats & Continue to Payment'}
                      </button>
                    </form>
                  ) : (
                    <section
                      aria-label="Seat hold and payment"
                      className="p-3.5 sm:p-gutter-lg rounded-2xl bg-surface-container-lowest border border-stone-200/70 shadow-card flex flex-col gap-gutter-lg"
                    >
                      <div className="flex flex-col gap-gutter-xs">
                        <span className="font-mono text-mono-sm text-secondary uppercase tracking-wide">
                          Seats Locked Temporarily
                        </span>
                        <h2 className="font-headline text-headline-md text-on-surface">
                          Complete Payment for {reservation.publicReference}
                        </h2>
                        <p className="font-body text-body-md text-on-surface-variant">
                          We are holding {reservation.seatCount}{' '}
                          {reservation.seatCount === 1 ? 'seat' : 'seats'} under{' '}
                          <strong className="text-on-surface">{reservation.leadName}</strong> (
                          {reservation.leadEmail}).
                        </p>
                        {/* Show booking pass only once confirmed; while unpaid, offer a subtle status link. */}
                        <a
                          href={`/booking/${reservation.publicReference}${buildBookingLookupQuery(reservation)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={
                            reservation.status === 'CONFIRMED'
                              ? 'self-start font-label text-label-md text-primary underline underline-offset-2 hover:text-secondary'
                              : 'self-start font-body text-body-sm text-on-surface-variant underline underline-offset-2 hover:text-on-surface'
                          }
                        >
                          {reservation.status === 'CONFIRMED'
                            ? 'View booking pass (opens in a new tab)'
                            : 'View reservation status (opens in a new tab)'}
                        </a>
                      </div>

                      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md p-gutter-md rounded-lg bg-surface border border-outline-variant">
                        <div>
                          <dt className="font-label text-label-sm text-on-surface-variant">
                            Participants
                          </dt>
                          <dd className="font-body text-body-md text-on-surface mt-0.5">
                            {reservation.travelers.map((t) => t.fullName).join(', ')}
                          </dd>
                        </div>
                        <div>
                          <dt className="font-label text-label-sm text-on-surface-variant">
                            Pickup Point
                          </dt>
                          <dd className="font-body text-body-md text-on-surface mt-0.5">
                            {reservation.pickupPoint || 'To be coordinated'}
                          </dd>
                        </div>
                      </dl>

                      {paymentMessage && (
                        <div
                          role={paymentPhase === 'failed' ? 'alert' : 'status'}
                          className={
                            paymentPhase === 'failed'
                              ? 'p-gutter-md rounded-md border border-error/40 bg-error-container/40 font-body text-body-md text-error'
                              : 'p-gutter-md rounded-md border border-primary/30 bg-primary-container/30 font-body text-body-md text-on-surface'
                          }
                        >
                          {paymentMessage}
                        </div>
                      )}

                      {effectiveHoldExpired ? (
                        <div className="flex flex-col gap-gutter-sm">
                          <p role="alert" className="font-body text-body-md text-error">
                            Your temporary reservation hold has expired and seats have been
                            released.
                          </p>
                          <button
                            type="button"
                            onClick={handleResetExpiredHold}
                            className="w-full min-h-[48px] px-gutter-xl rounded-md bg-primary text-on-primary font-label text-label-lg"
                          >
                            Start New Reservation
                          </button>
                        </div>
                      ) : paymentPhase === 'pending_capture' ? (
                        <button
                          type="button"
                          onClick={handleRefreshReservationStatus}
                          className="w-full min-h-[48px] px-gutter-xl rounded-md bg-primary text-on-primary font-label text-label-lg"
                        >
                          Refresh Booking Status
                        </button>
                      ) : (
                        <div className="flex flex-col gap-gutter-sm">
                          <button
                            type="button"
                            disabled={
                              paymentPhase === 'creating_order' ||
                              paymentPhase === 'checkout_open' ||
                              paymentPhase === 'verifying' ||
                              isCancelling
                            }
                            onClick={handleInitiatePayment}
                            className="w-full min-h-[48px] px-gutter-xl rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-primary/90 disabled:opacity-60 transition-colors"
                          >
                            {paymentPhase === 'creating_order'
                              ? 'Preparing Razorpay Order...'
                              : paymentPhase === 'checkout_open'
                                ? 'Opening secure checkout…'
                                : paymentPhase === 'verifying'
                                ? 'Verifying Payment...'
                                : `Pay ${reservation.upfrontFormatted ?? reservation.totalFormatted} with Razorpay`}
                          </button>

                          <button
                            type="button"
                            disabled={
                              isCancelling ||
                              paymentPhase === 'verifying' ||
                              paymentPhase === 'creating_order' ||
                              paymentPhase === 'checkout_open'
                            }
                            onClick={handleCancelHold}
                            className="w-full min-h-[44px] px-gutter-lg rounded-md border border-outline bg-surface text-on-surface font-label text-label-md hover:bg-surface-container disabled:opacity-50"
                          >
                            {isCancelling ? 'Releasing Hold...' : 'Cancel Hold & Edit Details'}
                          </button>
                          <PaymentHelpLink
                            whatsappUrl={siteSettings?.whatsappUrl}
                            bookingReference={reservation.publicReference}
                          />
                        </div>
                      )}
                    </section>
                  )}
                </div>

                <div className="md:col-span-5">
                  <CheckoutSummaryCard
                    trip={trip}
                    batch={batch}
                    seatCount={seatCount}
                    reservation={reservation}
                    quote={quote}
                    advanceTotalInr={effectivePaymentOption === 'ADVANCE' ? advanceTotalInr : null}
                    selectedPackage={selectedPackage}
                    gearLines={gearLines}
                  />
                </div>
              </div>
            )}
          </div>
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

      {/* On phones the pill would sit over amounts, pass actions and the footer status. */}
      <WhatsAppFloat
        whatsappUrl={siteSettings?.whatsappUrl ?? null}
        placementClassName="hidden md:inline-flex md:bottom-5"
      />
    </div>
  );
}
