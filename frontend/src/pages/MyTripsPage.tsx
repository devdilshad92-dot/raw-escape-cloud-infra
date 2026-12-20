import { Calendar, LogOut, MessageSquarePlus, Ticket } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { HandbookButton } from '../components/booking/HandbookDownload';
import { Footer } from '../components/landing/Footer';
import { Navbar } from '../components/landing/Navbar';
import { ServiceStatusDrawer } from '../components/landing/ServiceStatusDrawer';
import { Seo } from '../components/seo/Seo';
import { ApiError } from '../services/apiError';
import { fetchBookingHandbook } from '../services/handbookApi';
import {
  createPortalChangeRequest,
  fetchPortalTrips,
  openPortalSession,
} from '../services/cmsDepthApi';
import { fetchPublicServiceStatus, fetchPublicSettings } from '../services/landingApi';
import type {
  ChangeRequestKind,
  ChangeRequestStatus,
  PortalTripSummary,
} from '../types/cmsDepth';
import type { PublicServiceStatus, SiteSettings } from '../types/landing';
import { formatDateTimeIst, formatIsoDate, todayIst } from '../utils/batchLifecycle';
import { isTravelling } from '../utils/bookingStatus';

const INITIAL_STATUS: PublicServiceStatus = {
  state: 'checking',
  summary: 'Checking service availability...',
  lastCheckedAt: null,
};

const KIND_LABELS: Record<ChangeRequestKind, string> = {
  DATE_CHANGE: 'Date change',
  CANCELLATION: 'Cancellation',
  DETAILS: 'Update details',
  OTHER: 'Other request',
};

const STATUS_LABELS: Record<ChangeRequestStatus, string> = {
  OPEN: 'Open',
  APPROVED: 'Approved',
  DECLINED: 'Declined',
  DONE: 'Completed',
};

const CANCELLED_STATUSES = new Set(['CANCELLED', 'REFUND_PENDING', 'REFUNDED']);

/** Same rule as the server: a confirmed booking, before departure day. */
function canRequestChange(trip: PortalTripSummary): boolean {
  return isTravelling(trip.status) && trip.startDate > todayIst();
}

/**
 * Customer self-service portal (`/my-trips`).
 * Session token lives strictly in React state (never in URL, localStorage, or sessionStorage).
 */
export function MyTripsPage() {
  const [settings, setSettings] = useState<SiteSettings | null>(null);
  const [serviceStatus, setServiceStatus] = useState<PublicServiceStatus>(INITIAL_STATUS);
  const [isStatusOpen, setIsStatusOpen] = useState(false);

  // In-memory session token ONLY.
  const [portalToken, setPortalToken] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);

  // Sign-in form
  const [publicReference, setPublicReference] = useState('');
  const [email, setEmail] = useState('');
  const [isSigningIn, setIsSigningIn] = useState(false);

  // Trips state
  const [trips, setTrips] = useState<PortalTripSummary[]>([]);
  const [isLoadingTrips, setIsLoadingTrips] = useState(false);
  const [tripsError, setTripsError] = useState<string | null>(null);

  // Change request form state (per booking)
  const [openRequestRef, setOpenRequestRef] = useState<string | null>(null);
  const [requestKind, setRequestKind] = useState<ChangeRequestKind>('DATE_CHANGE');
  const [requestMessage, setRequestMessage] = useState('');
  const [isSubmittingRequest, setIsSubmittingRequest] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [requestSuccess, setRequestSuccess] = useState<string | null>(null);

  const refreshStatus = useCallback(async () => {
    setServiceStatus(INITIAL_STATUS);
    setServiceStatus(await fetchPublicServiceStatus());
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      fetchPublicSettings(controller.signal),
      fetchPublicServiceStatus(controller.signal),
    ])
      .then(([s, st]) => {
        setSettings(s);
        setServiceStatus(st);
      })
      .catch(() => {
        // Shell failures should not block portal sign-in.
      });
    return () => controller.abort();
  }, []);

  const clearSessionWithMessage = useCallback((msg: string | null) => {
    setPortalToken(null);
    setTrips([]);
    setOpenRequestRef(null);
    setRequestMessage('');
    setRequestSuccess(null);
    setSessionError(msg);
  }, []);

  const loadTrips = useCallback(
    async (token: string) => {
      setIsLoadingTrips(true);
      setTripsError(null);
      try {
        const list = await fetchPortalTrips(token);
        setTrips(list);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          clearSessionWithMessage('Your session has expired. Please enter your reference and email again.');
          return;
        }
        setTripsError(err instanceof Error ? err.message : 'Unable to load your trips.');
      } finally {
        setIsLoadingTrips(false);
      }
    },
    [clearSessionWithMessage],
  );

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setSessionError(null);
    setIsSigningIn(true);
    try {
      const session = await openPortalSession({
        publicReference: publicReference.trim().toUpperCase(),
        email: email.trim(),
      });
      setPortalToken(session.token);
      await loadTrips(session.token);
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : 'Unable to verify your booking details.');
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSubmitRequest = async (e: React.FormEvent, targetRef: string) => {
    e.preventDefault();
    if (!portalToken) return;
    const trimmed = requestMessage.trim();
    if (!trimmed) {
      setRequestError('Please describe what you would like to change.');
      return;
    }
    setIsSubmittingRequest(true);
    setRequestError(null);
    setRequestSuccess(null);
    try {
      const created = await createPortalChangeRequest(portalToken, targetRef, {
        kind: requestKind,
        message: trimmed,
      });
      setTrips((prev) =>
        prev.map((t) =>
          t.publicReference === targetRef
            ? { ...t, changeRequests: [created, ...t.changeRequests] }
            : t,
        ),
      );
      setRequestMessage('');
      setOpenRequestRef(null);
      setRequestSuccess(`Request submitted for ${targetRef}. Our team will reply here.`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearSessionWithMessage('Your session has expired. Please sign in again to submit your request.');
        return;
      }
      setRequestError(err instanceof Error ? err.message : 'Unable to submit your request.');
    } finally {
      setIsSubmittingRequest(false);
    }
  };

  const { upcoming, past } = useMemo(() => {
    const today = todayIst();
    const up: PortalTripSummary[] = [];
    const pa: PortalTripSummary[] = [];
    for (const trip of trips) {
      if (trip.endDate >= today && !CANCELLED_STATUSES.has(trip.status)) up.push(trip);
      else pa.push(trip);
    }
    return { upcoming: up, past: pa };
  }, [trips]);

  const renderTripCard = (trip: PortalTripSummary) => (
    <article
      key={trip.bookingId}
      className="flex flex-col gap-4 rounded-2xl border border-champagne/40 bg-white p-4 sm:p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-xs font-semibold uppercase tracking-wider text-champagne-ink">
            {trip.publicReference}
          </p>
          <h3 className="mt-0.5 font-headline text-xl font-semibold text-primary">
            {trip.tripTitle}
          </h3>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-on-surface-variant">
            <Calendar className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {formatIsoDate(trip.startDate)} – {formatIsoDate(trip.endDate)} · {trip.seatCount}{' '}
              {trip.seatCount === 1 ? 'seat' : 'seats'}
            </span>
          </p>
        </div>
        <span className="rounded-full border border-primary/20 bg-primary/5 px-3 py-1 text-xs font-medium text-primary">
          {trip.status.replace(/_/g, ' ')}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm tabular-nums text-on-surface">
        <span>
          Total: <strong>₹{trip.totalAmountInr.toLocaleString('en-IN')}</strong>
        </span>
        {trip.balanceDueInr > 0 && isTravelling(trip.status) && (
          <span className="text-accent-ink">
            Balance due: <strong>₹{trip.balanceDueInr.toLocaleString('en-IN')}</strong>
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <Link
          to={`/booking/${encodeURIComponent(trip.publicReference)}?token=${encodeURIComponent(trip.shareToken)}`}
          // This page's session ends when it closes, so the pass opens beside it.
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-white hover:opacity-95"
        >
          <Ticket className="h-4 w-4" aria-hidden="true" />
          View booking pass
        </Link>
        {isTravelling(trip.status) && (
          <HandbookButton
            load={() => fetchBookingHandbook(trip.publicReference, { token: trip.shareToken })}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full border border-primary/20 bg-white px-4 text-sm font-semibold text-primary hover:bg-surface-container-low"
          />
        )}
        {canRequestChange(trip) && (
          <button
            type="button"
            onClick={() => {
              setOpenRequestRef((prev) =>
                prev === trip.publicReference ? null : trip.publicReference,
              );
              setRequestError(null);
            }}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full border border-primary/20 bg-white px-4 text-sm font-semibold text-primary hover:bg-surface-container-low"
          >
            <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
            Request a change
          </button>
        )}
      </div>

      {openRequestRef === trip.publicReference && (
        <form
          onSubmit={(e) => void handleSubmitRequest(e, trip.publicReference)}
          className="space-y-3 rounded-xl border border-champagne/40 bg-surface-container-low p-4"
        >
          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">
              Request type
            </span>
            <select
              value={requestKind}
              onChange={(e) => setRequestKind(e.target.value as ChangeRequestKind)}
              className="min-h-[44px] rounded-lg border border-primary/20 bg-white px-3 text-base text-on-surface"
            >
              {(Object.keys(KIND_LABELS) as ChangeRequestKind[]).map((k) => (
                <option key={k} value={k}>
                  {KIND_LABELS[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">
              Message
            </span>
            <textarea
              rows={3}
              required
              maxLength={1000}
              value={requestMessage}
              onChange={(e) => setRequestMessage(e.target.value)}
              placeholder="Tell our team what you'd like to update..."
              className="min-h-[88px] rounded-lg border border-primary/20 bg-white p-3 text-base text-on-surface"
            />
          </label>
          {requestError && (
            <p role="alert" className="text-xs text-error">
              {requestError}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={isSubmittingRequest}
              className="min-h-[44px] rounded-full bg-primary px-5 text-sm font-semibold text-white disabled:opacity-50"
            >
              {isSubmittingRequest ? 'Sending...' : 'Submit request'}
            </button>
            <button
              type="button"
              onClick={() => setOpenRequestRef(null)}
              className="min-h-[44px] rounded-full border border-primary/20 bg-white px-4 text-sm font-medium text-primary"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {trip.changeRequests.length > 0 && (
        <div className="border-t border-primary/10 pt-3 space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">
            Your requests
          </h4>
          <ul className="space-y-2">
            {trip.changeRequests.map((req) => (
              <li
                key={req.id}
                className="rounded-xl border border-primary/10 bg-surface-container-low p-3 text-sm space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-primary">{KIND_LABELS[req.kind]}</span>
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-on-surface border border-primary/15">
                    {STATUS_LABELS[req.status]}
                  </span>
                </div>
                <p className="text-on-surface/90">{req.message}</p>
                {req.staffNote && (
                  <p className="rounded-lg bg-white p-2 text-xs text-primary border border-champagne/30">
                    <strong>Reply from our team:</strong> {req.staffNote}
                  </p>
                )}
                <p className="text-[11px] text-on-surface-variant">
                  Sent {formatDateTimeIst(req.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );

  return (
    <div className="flex min-h-screen flex-col bg-background text-on-surface">
      <Seo title="My Trips" siteTitle={settings?.siteTitle} noindex />
      <Navbar siteSettings={settings} />

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
        <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-champagne-ink">
              Traveller Portal
            </p>
            <h1 className="mt-1 font-headline text-3xl font-semibold text-primary">My Trips</h1>
          </div>
          {portalToken && (
            <button
              type="button"
              onClick={() => clearSessionWithMessage(null)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-primary/20 bg-white px-4 text-sm font-medium text-primary hover:bg-surface-container-low"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Sign out
            </button>
          )}
        </header>

        {!portalToken ? (
          <form
            onSubmit={(e) => void handleSignIn(e)}
            className="rounded-3xl border border-champagne/40 bg-white p-5 sm:p-8 shadow-sm space-y-4"
          >
            <p className="text-sm text-on-surface-variant">
              Enter any booking reference and the email used at checkout to view your trips, open
              your booking passes, or request a change. For privacy, your session lasts only while
              this page stays open.
            </p>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">
                Booking reference
              </span>
              <input
                type="text"
                required
                autoComplete="off"
                value={publicReference}
                onChange={(e) => setPublicReference(e.target.value)}
                placeholder="e.g. RE-ABC123"
                className="min-h-[44px] rounded-xl border border-primary/20 bg-white px-3.5 font-mono text-base uppercase text-on-surface"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">
                Email address
              </span>
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="min-h-[44px] rounded-xl border border-primary/20 bg-white px-3.5 text-base text-on-surface"
              />
            </label>
            {sessionError && (
              <p role="alert" className="rounded-xl bg-error-container/40 px-3.5 py-2.5 text-sm text-error">
                {sessionError}
              </p>
            )}
            <button
              type="submit"
              disabled={isSigningIn}
              className="min-h-[48px] w-full rounded-full bg-primary px-6 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-50 sm:w-auto"
            >
              {isSigningIn ? 'Verifying...' : 'View my trips'}
            </button>
          </form>
        ) : (
          <div className="space-y-8">
            {requestSuccess && (
              <p role="status" className="rounded-xl border border-primary/20 bg-primary/5 px-4 py-3 text-sm text-primary">
                {requestSuccess}
              </p>
            )}

            {isLoadingTrips ? (
              <div role="status" className="space-y-4">
                <div className="h-36 animate-pulse rounded-2xl bg-primary/10" />
                <div className="h-36 animate-pulse rounded-2xl bg-primary/10" />
              </div>
            ) : tripsError ? (
              <div role="alert" className="rounded-2xl border border-error/30 bg-error-container/30 p-5">
                <p className="mb-3 text-sm text-error">{tripsError}</p>
                <button
                  type="button"
                  onClick={() => void loadTrips(portalToken)}
                  className="min-h-[44px] rounded-full bg-primary px-5 text-sm font-semibold text-white"
                >
                  Retry
                </button>
              </div>
            ) : trips.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-primary/20 bg-white p-8 text-center text-sm text-on-surface-variant">
                No bookings found for this account yet.
              </div>
            ) : (
              <>
                <section aria-labelledby="upcoming-trips-heading" className="space-y-3">
                  <h2 id="upcoming-trips-heading" className="font-headline text-2xl font-semibold text-primary">
                    Upcoming trips ({upcoming.length})
                  </h2>
                  {upcoming.length === 0 ? (
                    <p className="rounded-2xl border border-dashed border-primary/20 bg-white p-5 text-sm text-on-surface-variant">
                      No upcoming trips scheduled.
                    </p>
                  ) : (
                    <div className="flex flex-col gap-4">{upcoming.map(renderTripCard)}</div>
                  )}
                </section>

                <section aria-labelledby="past-trips-heading" className="space-y-3">
                  <h2 id="past-trips-heading" className="font-headline text-2xl font-semibold text-primary">
                    Past and cancelled trips ({past.length})
                  </h2>
                  {past.length === 0 ? (
                    <p className="rounded-2xl border border-dashed border-primary/20 bg-white p-5 text-sm text-on-surface-variant">
                      No past or cancelled trips.
                    </p>
                  ) : (
                    <div className="flex flex-col gap-4">{past.map(renderTripCard)}</div>
                  )}
                </section>
              </>
            )}
          </div>
        )}
      </main>

      <Footer
        siteSettings={settings}
        serviceStatus={serviceStatus}
        onOpenStatusDrawer={() => setIsStatusOpen(true)}
      />
      <ServiceStatusDrawer
        isOpen={isStatusOpen}
        serviceStatus={serviceStatus}
        onClose={() => setIsStatusOpen(false)}
        onRefresh={() => void refreshStatus()}
      />
    </div>
  );
}
