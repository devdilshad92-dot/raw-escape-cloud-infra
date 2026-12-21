import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { BookingPassCard } from '../components/booking/BookingPassCard';
import { HandbookDownload } from '../components/booking/HandbookDownload';
import { PackingChecklist } from '../components/booking/PackingChecklist';
import { CertificateDownload } from '../components/certificates/CertificateDownload';
import { ArrowBackIcon, RefreshIcon } from '../components/common/Icons';
import { Footer } from '../components/landing/Footer';
import { Navbar } from '../components/landing/Navbar';
import { ServiceStatusDrawer } from '../components/landing/ServiceStatusDrawer';
import { WhatsAppFloat } from '../components/landing/WhatsAppFloat';
import { PaymentHelpLink } from '../components/booking/PaymentHelpLink';
import { ReservationPaymentButton } from '../components/booking/ReservationPaymentButton';
import { PostBookingGearPanel } from '../components/booking/PostBookingGearPanel';
import { DepartureHub } from '../components/booking/DepartureHub';
import { BookingWaiverCard } from '../components/booking/BookingWaiverCard';
import { EmergencyContactsForm } from '../components/booking/EmergencyContactsForm';
import { SquadReferralCard } from '../components/booking/SquadReferralCard';
import { TravelerSafetyWaiverCard } from '../components/booking/TravelerSafetyWaiverCard';
import { CustomerRosterCard } from '../components/booking/CustomerRosterCard';
import { GroupInvitationsPanel } from '../components/admin/bookings/GroupInvitationsPanel';
import {
  createBalanceOrder,
  fetchBookingByReference,
  verifyBalancePayment,
} from '../services/bookingApi';
import { openRazorpayCheckout } from '../services/razorpayCheckout';
import {
  fetchPublicServiceStatus,
  fetchPublicSettings,
  fetchPublicTripDetail,
} from '../services/landingApi';
import type { BookingReservation } from '../types/booking';
import type { GearItem, PublicServiceStatus, SiteSettings } from '../types/landing';
import {
  buildGoogleCalendarUrl,
  downloadBookingPassPdf,
  downloadCalendarIcs,
} from '../utils/passExports';
import { fetchBookingHandbook } from '../services/handbookApi';
import { isTravelling } from '../utils/bookingStatus';
import { Seo } from '../components/seo/Seo';

interface BookingLocationState {
  booking?: BookingReservation;
}

const INITIAL_STATUS: PublicServiceStatus = {
  state: 'checking',
  summary: 'Checking service availability...',
  lastCheckedAt: null,
};

/**
 * Booking Confirmation (/booking/:bookingId) & Authorized Digital Pass lookup view.
 */
export function BookingConfirmationPage() {
  const { bookingId = '' } = useParams<{ bookingId?: string }>();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();

  const stateBooking = (location.state as BookingLocationState | null)?.booking ?? null;
  const queryToken = searchParams.get('token');
  const queryEmail = searchParams.get('email');

  const [siteSettings, setSiteSettings] = useState<SiteSettings | null>(null);
  const [serviceStatus, setServiceStatus] = useState<PublicServiceStatus>(INITIAL_STATUS);
  const [booking, setBooking] = useState<BookingReservation | null>(() => {
    if (stateBooking && (!bookingId || stateBooking.publicReference === bookingId.toUpperCase())) {
      return stateBooking;
    }
    return null;
  });

  const [authEmail, setAuthEmail] = useState<string>(
    queryEmail || stateBooking?.leadEmail || '',
  );
  const [lookupRef, setLookupRef] = useState<string>(bookingId.toUpperCase());
  const [lookupEmail, setLookupEmail] = useState<string>(queryEmail || '');
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupInvalidField, setLookupInvalidField] = useState<'reference' | 'email' | null>(
    null,
  );

  const [isLoading, setIsLoading] = useState<boolean>(
    Boolean(bookingId && (queryToken || queryEmail) && !stateBooking),
  );
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [isPayingBalance, setIsPayingBalance] = useState<boolean>(false);
  const [balanceMessage, setBalanceMessage] = useState<string | null>(null);
  const [balanceError, setBalanceError] = useState<string | null>(null);
  const [isStatusDrawerOpen, setIsStatusDrawerOpen] = useState<boolean>(false);
  const [packingProgress, setPackingProgress] = useState<{ packed: number; total: number }>({
    packed: 0,
    total: 0,
  });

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

    async function loadShell() {
      try {
        const [settingsData, statusData] = await Promise.all([
          fetchPublicSettings(controller.signal),
          fetchPublicServiceStatus(controller.signal),
        ]);
        setSiteSettings(settingsData);
        setServiceStatus(statusData);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        // Shell load failures shouldn't hide a verified booking pass already in state.
      }
    }

    void loadShell();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    setLookupRef(bookingId.toUpperCase());
  }, [bookingId]);

  // Gear can be added to a confirmed booking until the trek starts, when the CMS allows it.
  const paymentsPaused = siteSettings?.onlinePaymentsEnabled === false;
  const addonConfig =
    siteSettings?.postBookingAddons?.enabled && !paymentsPaused
      ? siteSettings.postBookingAddons
      : null;
  const [waiverInUse, setWaiverInUse] = useState(false);
  const todayIso = new Date().toLocaleDateString('en-CA');
  const hubConfig = siteSettings?.departureHub?.enabled ? siteSettings.departureHub : null;
  const showHub = Boolean(hubConfig && booking?.status === 'CONFIRMED');
  const canEditContacts = Boolean(
    booking?.status === 'CONFIRMED' &&
      booking.batch.startDate > todayIso &&
      booking.travelers.length > 0,
  );
  const canAddGear = Boolean(
    addonConfig && booking?.status === 'CONFIRMED' && booking.batch.startDate > todayIso,
  );
  const tripSlug = booking?.batch.tripSlug;
  const [gearItems, setGearItems] = useState<GearItem[]>([]);

  useEffect(() => {
    if (!canAddGear || !tripSlug) return undefined;
    const controller = new AbortController();
    fetchPublicTripDetail(tripSlug, controller.signal)
      .then((trip) => setGearItems(trip.gearItems ?? []))
      .catch(() => setGearItems([]));
    return () => controller.abort();
  }, [canAddGear, tripSlug]);

  useEffect(() => {
    if (!bookingId || (!queryToken && !queryEmail)) {
      return undefined;
    }

    const controller = new AbortController();
    if (!booking) {
      setIsLoading(true);
    }
    setError(null);

    async function fetchAuthorizedBooking() {
      try {
        const fetched = await fetchBookingByReference(
          bookingId,
          { token: queryToken, email: queryEmail ?? undefined },
          controller.signal,
        );
        setBooking(fetched);
        setAuthEmail(fetched.leadEmail);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        if (!booking) {
          setError(err instanceof Error ? err.message : 'Unable to verify booking pass.');
        }
      } finally {
        setIsLoading(false);
      }
    }

    void fetchAuthorizedBooking();
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookingId, queryToken, queryEmail]);

  const handleRefreshBooking = async () => {
    if (!booking) {
      return;
    }
    setIsRefreshing(true);
    setError(null);
    try {
      const latest = await fetchBookingByReference(booking.publicReference, {
        token: queryToken ?? booking.lookupToken,
        email: authEmail || booking.leadEmail,
      });
      setBooking(latest);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refresh booking status.');
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleAuthorizedLookup = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleanedRef = lookupRef.trim().toUpperCase();
    const cleanedEmail = lookupEmail.trim().toLowerCase();

    if (cleanedRef.length < 4) {
      setLookupError('Enter your booking reference (for example RE-XXXXXXXXXX).');
      setLookupInvalidField('reference');
      document.getElementById('booking-lookup-reference')?.focus();
      return;
    }
    if (!cleanedEmail.includes('@') || !cleanedEmail.includes('.')) {
      setLookupError('Enter the email address used during booking.');
      setLookupInvalidField('email');
      document.getElementById('booking-lookup-email')?.focus();
      return;
    }

    setLookupError(null);
    setLookupInvalidField(null);
    setError(null);
    setIsLoading(true);

    try {
      const found = await fetchBookingByReference(cleanedRef, { email: cleanedEmail });
      setBooking(found);
      setAuthEmail(found.leadEmail);
      navigate(`/booking/${found.publicReference}`, {
        replace: true,
        state: { booking: found },
      });
    } catch (err) {
      setLookupError(
        err instanceof Error
          ? err.message
          : 'No matching booking found for that reference and email.',
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      <Seo title="Booking Confirmation" siteTitle={siteSettings?.siteTitle} noindex />
      <Navbar
        siteSettings={siteSettings}
        serviceStatus={serviceStatus}
        onOpenStatusDrawer={() => setIsStatusDrawerOpen(true)}
      />

      <main className="flex-1 w-full max-w-3xl mx-auto px-page-margin md:px-gutter-xl py-gutter-xl flex flex-col gap-gutter-xl">
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <Link
            to="/destinations"
            className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full bg-surface-container-low border border-outline-variant text-on-surface hover:bg-surface-container transition-colors font-label text-label-md"
          >
            <ArrowBackIcon className="w-4 h-4" />
            <span>Explore Destinations</span>
          </Link>

          <span className="font-mono text-mono-sm text-on-surface-variant">
            Digital Adventure Pass
          </span>
        </div>

        {isLoading ? (
          <div
            aria-busy="true"
            aria-label="Loading booking pass"
            className="h-80 rounded-xl bg-surface-container-low border border-outline-variant animate-pulse"
          />
        ) : booking ? (
          <>
            <BookingPassCard booking={booking} siteTitle={siteSettings?.siteTitle} />

            {error && (
              <p role="alert" className="font-body text-body-md text-error">
                {error}
              </p>
            )}

            <section
              aria-label="Pass actions"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-gutter-sm"
            >
              <button
                type="button"
                onClick={() => void downloadBookingPassPdf(booking, siteSettings?.siteTitle)}
                className="min-h-[48px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-primary/90 transition-colors"
              >
                Download PDF Pass
              </button>

              {!showHub && (
                <>
                  <button
                    type="button"
                    onClick={() => downloadCalendarIcs(booking, siteSettings?.siteTitle)}
                    className="min-h-[48px] px-gutter-lg rounded-md bg-secondary-container text-on-secondary-container font-label text-label-lg hover:opacity-90 transition-opacity"
                  >
                    Download Calendar (.ics)
                  </button>

                  <a
                    href={buildGoogleCalendarUrl(booking, siteSettings?.siteTitle)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[48px] px-gutter-lg rounded-md border border-outline bg-surface text-on-surface font-label text-label-lg hover:bg-surface-container transition-colors inline-flex items-center justify-center"
                  >
                    Google Calendar
                  </a>
                </>
              )}

              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[48px] px-gutter-lg rounded-md border border-outline bg-surface text-on-surface font-label text-label-lg hover:bg-surface-container transition-colors"
              >
                Print Pass
              </button>

              <button
                type="button"
                disabled={isRefreshing}
                onClick={handleRefreshBooking}
                className="min-h-[48px] px-gutter-lg rounded-md border border-outline bg-surface text-on-surface font-label text-label-lg hover:bg-surface-container transition-colors inline-flex items-center justify-center gap-gutter-xs disabled:opacity-60"
              >
                <RefreshIcon className="w-4 h-4" />
                <span>{isRefreshing ? 'Refreshing...' : 'Refresh Status'}</span>
              </button>

              {booking.status === 'RESERVED' || booking.status === 'PAYMENT_FAILED' ? (
                <>
                  {booking.status === 'RESERVED' ? (
                    // Pay for this reservation itself; /book/ would start a new booking,
                    // which fails on a full departure (e.g. seats taken from a waitlist offer).
                    <ReservationPaymentButton
                      booking={booking}
                      auth={{
                        token: queryToken ?? booking.lookupToken,
                        email: authEmail || booking.leadEmail,
                      }}
                      siteTitle={siteSettings?.siteTitle}
                      onUpdated={setBooking}
                    />
                  ) : (
                    <Link
                      to={`/book/${booking.batch.id}`}
                      className="min-h-[48px] px-gutter-lg rounded-md bg-secondary-container text-on-secondary-container font-label text-label-lg inline-flex items-center justify-center"
                    >
                      Complete Payment
                    </Link>
                  )}
                  <PaymentHelpLink
                    whatsappUrl={siteSettings?.whatsappUrl}
                    bookingReference={booking.publicReference}
                  />
                </>
              ) : booking.status === 'PAYMENT_PENDING' ? (
                <p role="status" className="text-sm text-on-surface-variant">
                  We have your payment and are waiting for the bank to confirm it. Do not pay
                  again. Use Refresh Status to check.
                </p>
              ) : (
                <Link
                  to="/destinations"
                  className="min-h-[48px] px-gutter-lg rounded-md border border-outline bg-surface-container-low text-on-surface font-label text-label-lg hover:bg-surface-container transition-colors inline-flex items-center justify-center"
                >
                  Browse More Treks
                </Link>
              )}
            </section>

            {booking.status === 'CONFIRMED' && (booking.balanceDueInr ?? 0) > 0 && (
              <section
                aria-label="Remaining balance payment"
                className="rounded-2xl border border-amber-200/80 bg-amber-50/70 p-4 sm:p-5 flex flex-col gap-3"
              >
                <div className="flex flex-col gap-1">
                  <p className="font-label text-[11px] font-semibold uppercase tracking-wider text-[#B45309]">
                    Balance Due Before Departure
                  </p>
                  <p className="font-body text-sm text-[#0B1F17]">
                    {paymentsPaused
                      ? siteSettings?.onlineBookingPausedMessage ||
                        `Online payment is paused for now. Please contact us to pay your ₹${(booking.balanceDueInr ?? 0).toLocaleString('en-IN')} balance another way.`
                      : 'Clear your remaining trek balance online anytime before boarding.'}
                  </p>
                </div>
                {balanceError && (
                  <p role="alert" className="font-body text-sm font-medium text-rose-700">
                    {balanceError}
                  </p>
                )}
                {balanceMessage && (
                  <p role="status" className="font-body text-sm font-medium text-[#1E4635]">
                    {balanceMessage}
                  </p>
                )}
                {paymentsPaused && siteSettings?.whatsappUrl && (
                  <a
                    href={siteSettings.whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#1E4635] px-5 font-label text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#0B1F17]"
                  >
                    Contact on WhatsApp
                  </a>
                )}
                {!paymentsPaused && (
                  <button
                    type="button"
                    disabled={isPayingBalance}
                    onClick={async () => {
                      setBalanceError(null);
                      setBalanceMessage(null);
                      setIsPayingBalance(true);
                      const auth = {
                        token: queryToken ?? booking.lookupToken,
                        email: authEmail || booking.leadEmail,
                      };
                      try {
                        const order = await createBalanceOrder(booking.publicReference, auth);
                        const opened = await openRazorpayCheckout({
                          key: order.keyId,
                          amount: order.amountPaise,
                          currency: order.currency,
                          name: siteSettings?.siteTitle || 'Raw Escape',
                          description: `Remaining balance for ${booking.publicReference}`,
                          order_id: order.orderId,
                          prefill: {
                            name: booking.leadName,
                            email: booking.leadEmail,
                            contact: booking.leadPhone,
                          },
                          theme: { color: '#1E4635' },
                          modal: {
                            ondismiss: () => {
                              setIsPayingBalance(false);
                            },
                          },
                          handler: async (response) => {
                            try {
                              const updated = await verifyBalancePayment(
                                booking.publicReference,
                                {
                                  razorpayOrderId: response.razorpay_order_id,
                                  razorpayPaymentId: response.razorpay_payment_id,
                                  razorpaySignature: response.razorpay_signature,
                                },
                                auth,
                              );
                              setBooking(updated);
                              setBalanceMessage('Remaining balance paid! Your pass is now settled in full.');
                            } catch (verifyErr) {
                              setBalanceError(
                                verifyErr instanceof Error
                                  ? verifyErr.message
                                  : 'Unable to verify balance payment.',
                              );
                            } finally {
                              setIsPayingBalance(false);
                            }
                          },
                        });
                        if (!opened) {
                          setBalanceError(
                            'Unable to load Razorpay Checkout. Please allow checkout.razorpay.com and retry.',
                          );
                          setIsPayingBalance(false);
                        }
                      } catch (err) {
                        setBalanceError(
                          err instanceof Error ? err.message : 'Unable to start balance payment.',
                        );
                        setIsPayingBalance(false);
                      }
                    }}
                    className="min-h-[48px] w-full rounded-xl bg-[#1E4635] px-5 font-label text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#0B1F17] disabled:opacity-60"
                  >
                    {isPayingBalance
                      ? 'Preparing Razorpay Checkout...'
                      : `Pay Remaining Balance (₹${(booking.balanceDueInr ?? 0).toLocaleString('en-IN')}) via UPI / Card`}
                  </button>
                )}
              </section>
            )}

            {(booking.status === 'CONFIRMED' || booking.status === 'RESERVED') &&
              booking.batch.startDate > todayIso &&
              (queryToken ?? booking.lookupToken) && (
                <CustomerRosterCard
                  key={`roster-${booking.publicReference}`}
                  booking={booking}
                  shareToken={(queryToken ?? booking.lookupToken) as string}
                  onUpdated={setBooking}
                />
              )}

            {(booking.status === 'CONFIRMED' || booking.status === 'RESERVED') &&
              booking.batch.startDate > todayIso &&
              booking.seatCount >= 2 &&
              (queryToken ?? booking.lookupToken) && (
                <GroupInvitationsPanel
                  key={`group-invites-${booking.publicReference}`}
                  mode="coordinator"
                  publicReference={booking.publicReference}
                  shareToken={(queryToken ?? booking.lookupToken) as string}
                  seatCount={booking.seatCount}
                />
              )}

            {(booking.status === 'CONFIRMED' || booking.status === 'RESERVED') &&
              booking.batch.startDate >= todayIso && (
                <TravelerSafetyWaiverCard
                  key={`safety-${booking.publicReference}`}
                  booking={booking}
                  auth={{
                    token: queryToken ?? booking.lookupToken,
                    email: authEmail || booking.leadEmail,
                  }}
                  onUpdated={setBooking}
                  signedWaivers={waiverInUse}
                />
              )}

            {booking.status === 'CONFIRMED' && booking.travelers.length > 0 && (
              <BookingWaiverCard
                key={`waiver-${booking.publicReference}`}
                booking={booking}
                auth={{
                  token: queryToken ?? booking.lookupToken,
                  email: authEmail || booking.leadEmail,
                }}
                onLoaded={setWaiverInUse}
              />
            )}

            {showHub && hubConfig && (
              <DepartureHub
                booking={booking}
                config={hubConfig}
                packing={packingProgress}
                siteTitle={siteSettings?.siteTitle}
              />
            )}

            {canEditContacts && (
              <EmergencyContactsForm
                key={`emergency-${booking.publicReference}`}
                booking={booking}
                config={hubConfig}
                auth={{
                  token: queryToken ?? booking.lookupToken,
                  email: authEmail || booking.leadEmail,
                }}
                onUpdated={setBooking}
              />
            )}

            {booking.status === 'CONFIRMED' &&
              booking.squadReferralCode &&
              siteSettings?.enableSquadReferrals &&
              (siteSettings.referralDiscountInr ?? 0) > 0 && (
                <SquadReferralCard
                  squadReferralCode={booking.squadReferralCode}
                  referralDiscountInr={siteSettings.referralDiscountInr ?? 0}
                  tripTitle={booking.batch.tripTitle}
                  batchId={booking.batch.id}
                />
              )}

            {canAddGear && addonConfig && gearItems.length > 0 && (
              <PostBookingGearPanel
                booking={booking}
                config={addonConfig}
                gearItems={gearItems}
                auth={{
                  token: queryToken ?? booking.lookupToken,
                  email: authEmail || booking.leadEmail,
                }}
                siteTitle={siteSettings?.siteTitle}
                onBookingUpdated={setBooking}
              />
            )}

            {isTravelling(booking.status) && (
              <HandbookDownload
                load={() =>
                  fetchBookingHandbook(booking.publicReference, {
                    token: queryToken ?? booking.lookupToken,
                    email: authEmail || booking.leadEmail,
                  })
                }
              />
            )}

            {booking.status === 'COMPLETED' && (
              <CertificateDownload
                publicReference={booking.publicReference}
                tripTitle={booking.batch.tripTitle}
                auth={{
                  token: queryToken ?? booking.lookupToken,
                  email: authEmail || booking.leadEmail,
                }}
              />
            )}

            {booking.status !== 'COMPLETED' && booking.packingList && booking.packingList.length > 0 && (
              <PackingChecklist
                key={`packing-${booking.publicReference}`}
                bookingReference={booking.publicReference}
                groups={booking.packingList}
                onProgressChange={setPackingProgress}
              />
            )}
          </>
        ) : (
          error && (
            <div
              role="alert"
              className="rounded-xl border border-error/30 bg-error-container/40 p-gutter-lg flex flex-col gap-gutter-xs"
            >
              <h1 className="font-headline text-title-lg text-on-surface">
                Unable to load booking pass
              </h1>
              <p className="font-body text-body-md text-on-surface-variant">{error}</p>
            </div>
          )
        )}

        <section
          aria-labelledby="lookup-pass-heading"
          className="p-gutter-lg rounded-xl bg-surface-container-low border border-outline-variant flex flex-col gap-gutter-md"
        >
          <div>
            <h2 id="lookup-pass-heading" className="font-headline text-title-md text-on-surface">
              {booking ? 'Lookup Another Booking Pass' : 'Verify & View Your Booking Pass'}
            </h2>
            <p className="font-body text-body-sm text-on-surface-variant mt-0.5">
              For privacy protection, enter both your booking reference and the email address used
              at checkout.
            </p>
          </div>

          <form
            onSubmit={handleAuthorizedLookup}
            noValidate
            className="grid grid-cols-1 sm:grid-cols-12 gap-gutter-sm items-end"
          >
            <label className="sm:col-span-5 flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface-variant">
                Booking Reference
              </span>
              <input
                type="text"
                value={lookupRef}
                id="booking-lookup-reference"
                aria-invalid={lookupInvalidField === 'reference'}
                aria-describedby={lookupInvalidField === 'reference' ? 'booking-lookup-error' : undefined}
                onChange={(e) => setLookupRef(e.target.value)}
                placeholder="e.g. RE-8K2P9Q4W7Z"
                className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-mono text-body-md text-on-surface uppercase aria-[invalid=true]:border-error"
              />
            </label>

            <label className="sm:col-span-5 flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface-variant">
                Email Address
              </span>
              <input
                type="email"
                value={lookupEmail}
                id="booking-lookup-email"
                aria-invalid={lookupInvalidField === 'email'}
                aria-describedby={lookupInvalidField === 'email' ? 'booking-lookup-error' : undefined}
                onChange={(e) => setLookupEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface aria-[invalid=true]:border-error"
              />
            </label>

            <button
              type="submit"
              className="sm:col-span-2 min-h-[44px] px-gutter-md rounded-md bg-secondary text-on-secondary font-label text-label-lg hover:bg-primary transition-colors"
            >
              View Pass
            </button>
          </form>

          {lookupError && (
            <p id="booking-lookup-error" role="alert" className="font-body text-body-sm text-error">
              {lookupError}
            </p>
          )}
        </section>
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

