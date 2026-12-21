import { Calendar, CheckCircle2, Clock, ShieldAlert, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link, useNavigate } from 'react-router-dom';
import { RefundRulesList } from '../components/booking/RefundRulesList';
import { ApiError } from '../services/apiError';
import { fetchRefundRules } from '../services/landingApi';
import {
  acceptWaitlistOffer,
  declineWaitlistOffer,
  resolveWaitlistOffer,
  type WaitlistOfferPublic,
} from '../services/waitlistOffersApi';
import type { RefundRules } from '../types/bookingChanges';
import { formatIsoDate } from '../utils/batchLifecycle';

const INVALID_MESSAGE = 'This offer link is not valid.';

function readHashToken(): string {
  const hash = window.location.hash || '';
  const match = hash.match(/(?:^#|&)t=([^&]+)/);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]).trim();
  } catch {
    return match[1].trim();
  }
}

function formatExpiryTimestamp(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'Asia/Kolkata',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function formatCountdown(expiresAt: string, nowMs: number): string {
  const remainingMs = new Date(expiresAt).getTime() - nowMs;
  if (Number.isNaN(remainingMs) || remainingMs <= 0) {
    return 'Offer window has ended';
  }
  const totalMinutes = Math.ceil(remainingMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return remHours > 0 ? `${days}d ${remHours}h left` : `${days}d left`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m left` : `${hours}h left`;
  }
  return `${minutes} min left`;
}

export function WaitlistOfferPage() {
  const navigate = useNavigate();
  // Capture token in memory once so StrictMode re-effects still have it after stripping the hash.
  const [token] = useState<string>(() => readHashToken());

  const [loading, setLoading] = useState(Boolean(token));
  const [invalidMessage, setInvalidMessage] = useState<string | null>(
    token ? null : INVALID_MESSAGE,
  );
  const [offer, setOffer] = useState<WaitlistOfferPublic | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [actionError, setActionError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [confirmingDecline, setConfirmingDecline] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [refundRules, setRefundRules] = useState<RefundRules | null>(null);
  const [rulesAccepted, setRulesAccepted] = useState(false);
  const [packageId, setPackageId] = useState<string>('');

  useEffect(() => {
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, []);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    setLoading(true);
    setInvalidMessage(null);
    resolveWaitlistOffer(token, controller.signal)
      .then((data) => {
        setOffer(data);
        setNowMs(Date.now());
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.status === 410) {
          setInvalidMessage(err.message || INVALID_MESSAGE);
        } else {
          setInvalidMessage(err instanceof Error ? err.message : INVALID_MESSAGE);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [token]);

  // Same refund rules and consent as the normal checkout.
  const tripSlug = offer?.tripSlug;
  useEffect(() => {
    if (!tripSlug) return;
    const controller = new AbortController();
    fetchRefundRules(tripSlug, controller.signal)
      .then((rules) => setRefundRules(rules?.rules ? rules : null))
      .catch(() => {
        if (!controller.signal.aborted) setRefundRules(null);
      });
    return () => controller.abort();
  }, [tripSlug]);

  // Update the countdown at most once per minute for accessibility and battery efficiency.
  useEffect(() => {
    if (!offer || offer.status !== 'OFFERED' || !offer.expiresAt) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, [offer]);

  const packages = offer?.packages ?? [];
  const needsPackage = packages.length > 0 && !packageId;
  const needsConsent = Boolean(refundRules) && !rulesAccepted;

  const handleAccept = async () => {
    if (needsPackage) {
      setActionError('Choose a package first.');
      return;
    }
    if (needsConsent) {
      setActionError('Please read and accept the cancellation and refund rules first.');
      return;
    }
    setAccepting(true);
    setActionError(null);
    try {
      const res = await acceptWaitlistOffer(token, {
        acceptedPolicyId: refundRules && rulesAccepted ? refundRules.policyId : null,
        packageId: packageId || null,
      });
      navigate(
        `/booking/${encodeURIComponent(res.publicReference)}?token=${encodeURIComponent(res.lookupToken)}`,
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 410) {
        setOffer(null);
        setInvalidMessage(err.message || INVALID_MESSAGE);
      } else {
        if (err instanceof ApiError && err.code === 'refund_policy_not_accepted' && tripSlug) {
          // The rules changed since the page loaded: show the current ones again.
          setRulesAccepted(false);
          setRefundRules(await fetchRefundRules(tripSlug).catch(() => null));
        }
        setActionError(
          err instanceof Error ? err.message : 'Unable to reserve seats from this offer.',
        );
      }
    } finally {
      setAccepting(false);
    }
  };

  const handleDecline = async () => {
    setDeclining(true);
    setActionError(null);
    try {
      const updated = await declineWaitlistOffer(token);
      setOffer(updated);
      setConfirmingDecline(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 410) {
        setOffer(null);
        setInvalidMessage(err.message || INVALID_MESSAGE);
      } else {
        setActionError(err instanceof Error ? err.message : 'Unable to decline this offer.');
      }
    } finally {
      setDeclining(false);
    }
  };

  const seatWord = offer && offer.seatsRequested === 1 ? 'seat' : 'seats';
  const isExpiredByClock = Boolean(
    offer?.status === 'OFFERED' &&
      offer.expiresAt &&
      new Date(offer.expiresAt).getTime() <= nowMs,
  );
  const displayStatus = isExpiredByClock ? 'EXPIRED' : offer?.status;

  return (
    <div className="min-h-screen bg-surface text-on-surface">
      <Helmet>
        <title>Waitlist Seat Offer | Raw Escape</title>
        <meta name="robots" content="noindex,nofollow" />
      </Helmet>

      <header className="border-b border-champagne/30 bg-white">
        <div className="mx-auto flex max-w-2xl items-center justify-between px-4 py-4">
          <Link to="/" className="font-headline text-xl font-semibold text-primary">
            Raw Escape
          </Link>
          <span className="text-xs font-medium uppercase tracking-wider text-champagne-ink">
            Waitlist offer
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 py-8 sm:py-12">
        {loading && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-2xl border border-champagne/30 bg-white p-8 text-center shadow-sm"
          >
            <p className="text-sm text-on-surface-variant">Checking your seat offer…</p>
          </div>
        )}

        {!loading && invalidMessage && (
          <section
            role="alert"
            className="space-y-4 rounded-2xl border border-champagne/40 bg-white p-6 text-center shadow-sm sm:p-8"
          >
            <ShieldAlert className="mx-auto h-10 w-10 text-accent-ink" aria-hidden="true" />
            <h1 className="font-headline text-2xl font-semibold text-primary">Offer link invalid</h1>
            <p className="text-sm leading-relaxed text-on-surface-variant">{invalidMessage}</p>
            <Link
              to="/destinations"
              className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-primary px-6 text-sm font-semibold text-white"
            >
              Browse departures
            </Link>
          </section>
        )}

        {!loading && offer && (
          <div className="space-y-6">
            <section className="space-y-2 rounded-2xl border border-champagne/40 bg-white p-5 shadow-sm sm:p-6">
              <p className="font-mono text-xs font-semibold uppercase tracking-wider text-champagne-ink">
                {offer.batchCode}
              </p>
              <h1 className="font-headline text-2xl font-semibold text-primary sm:text-3xl">
                {offer.tripTitle}
              </h1>
              <p className="flex items-center gap-2 text-sm text-on-surface-variant">
                <Calendar className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {formatIsoDate(offer.startDate)} – {formatIsoDate(offer.endDate)}
                </span>
              </p>
              <p className="text-sm text-on-surface-variant tabular-nums">
                Hi <strong className="text-on-surface">{offer.firstName}</strong> ·{' '}
                {offer.seatsRequested} {seatWord}
              </p>
            </section>

            {displayStatus === 'OFFERED' && (
              <section className="space-y-5 rounded-2xl border border-champagne/40 bg-white p-5 shadow-sm sm:p-6">
                <div className="space-y-2">
                  <h2 className="font-headline text-xl font-semibold text-primary tabular-nums">
                    We&apos;re holding {offer.seatsRequested} {seatWord} for you
                    {offer.expiresAt ? ` until ${formatExpiryTimestamp(offer.expiresAt)} IST` : ''}
                  </h2>
                  {offer.expiresAt && (
                    <p
                      role="status"
                      aria-live="polite"
                      className="inline-flex items-center gap-1.5 rounded-full border border-champagne/40 bg-surface px-3 py-1 text-xs font-semibold text-champagne-ink tabular-nums"
                    >
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{formatCountdown(offer.expiresAt, nowMs)}</span>
                    </p>
                  )}
                  <p className="text-sm leading-relaxed text-on-surface-variant">
                    Accepting turns this offer hold into a short booking reservation. Seat reserved —
                    complete payment within the checkout window to finish booking.
                  </p>
                </div>

                {packages.length > 0 && (
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-semibold text-on-surface">Choose a package</legend>
                    {packages.map((pkg) => (
                      <label
                        key={pkg.id}
                        className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 rounded-xl border border-champagne/40 px-3 py-2 text-sm has-[:checked]:border-primary"
                      >
                        <span className="flex items-center gap-2">
                          <input
                            type="radio"
                            name="waitlist-offer-package"
                            value={pkg.id}
                            checked={packageId === pkg.id}
                            onChange={() => setPackageId(pkg.id)}
                          />
                          {pkg.name}
                        </span>
                        <span className="tabular-nums text-on-surface-variant">
                          ₹{pkg.priceInr.toLocaleString('en-IN')} / seat
                        </span>
                      </label>
                    ))}
                  </fieldset>
                )}

                {refundRules && (
                  <div className="space-y-2 rounded-xl border border-champagne/40 bg-surface p-3">
                    <p className="text-sm font-semibold text-on-surface">
                      Cancellation and refund rules
                    </p>
                    <RefundRulesList rules={refundRules} />
                    <label className="flex min-h-[44px] cursor-pointer items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={rulesAccepted}
                        onChange={(e) => setRulesAccepted(e.target.checked)}
                      />
                      <span>I have read and accept these cancellation and refund rules.</span>
                    </label>
                  </div>
                )}

                {actionError && (
                  <p
                    role="alert"
                    className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"
                  >
                    {actionError}
                  </p>
                )}

                {!confirmingDecline ? (
                  <div className="flex flex-col gap-3 sm:flex-row">
                    <button
                      type="button"
                      disabled={accepting}
                      onClick={() => void handleAccept()}
                      className="inline-flex min-h-[48px] flex-1 items-center justify-center rounded-full bg-primary px-6 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
                    >
                      {accepting ? 'Reserving seats…' : 'Accept & reserve seats'}
                    </button>
                    <button
                      type="button"
                      disabled={accepting}
                      onClick={() => setConfirmingDecline(true)}
                      className="inline-flex min-h-[48px] items-center justify-center rounded-full border border-primary/30 bg-white px-6 text-sm font-semibold text-primary hover:bg-surface disabled:opacity-60"
                    >
                      Decline offer
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3 rounded-xl border border-rose-200 bg-rose-50 p-4">
                    <p className="text-sm font-medium text-rose-900">
                      Declining releases your {offer.seatsRequested} held {seatWord} immediately so
                      the next traveller on the waitlist can book.
                    </p>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <button
                        type="button"
                        disabled={declining}
                        onClick={() => void handleDecline()}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-rose-700 px-5 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
                      >
                        {declining ? 'Releasing seats…' : 'Yes, decline and release seats'}
                      </button>
                      <button
                        type="button"
                        disabled={declining}
                        onClick={() => setConfirmingDecline(false)}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-full border border-rose-300 bg-white px-5 text-sm font-semibold text-rose-900 hover:bg-rose-50"
                      >
                        Keep offer
                      </button>
                    </div>
                  </div>
                )}
              </section>
            )}

            {displayStatus === 'EXPIRED' && (
              <section
                role="status"
                className="space-y-4 rounded-2xl border border-champagne/40 bg-white p-6 text-center shadow-sm sm:p-8"
              >
                <Clock className="mx-auto h-10 w-10 text-champagne-ink" aria-hidden="true" />
                <h2 className="font-headline text-2xl font-semibold text-primary">
                  This offer has expired
                </h2>
                <p className="text-sm text-on-surface-variant">
                  The hold window has ended and these seats have been released back to the waitlist.
                </p>
                <Link
                  to="/destinations"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-primary px-6 text-sm font-semibold text-white"
                >
                  Browse departures
                </Link>
              </section>
            )}

            {displayStatus === 'DECLINED' && (
              <section
                role="status"
                className="space-y-4 rounded-2xl border border-champagne/40 bg-white p-6 text-center shadow-sm sm:p-8"
              >
                <XCircle className="mx-auto h-10 w-10 text-on-surface-variant" aria-hidden="true" />
                <h2 className="font-headline text-2xl font-semibold text-primary">
                  Offer declined
                </h2>
                <p className="text-sm text-on-surface-variant">
                  Your held {seatWord} have been released to the next traveller on the waitlist.
                </p>
                <Link
                  to="/destinations"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-primary px-6 text-sm font-semibold text-white"
                >
                  Explore other treks
                </Link>
              </section>
            )}

            {displayStatus === 'ACCEPTED' && (
              <section
                role="status"
                className="space-y-4 rounded-2xl border border-emerald-200 bg-white p-6 text-center shadow-sm sm:p-8"
              >
                <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-700" aria-hidden="true" />
                <h2 className="font-headline text-2xl font-semibold text-primary">
                  Offer already accepted
                </h2>
                <p className="text-sm text-on-surface-variant">
                  This offer was already converted into a seat reservation. Open your booking link
                  to complete payment if it is still pending.
                </p>
                <Link
                  to="/my-trips"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-primary px-6 text-sm font-semibold text-white"
                >
                  View my trips
                </Link>
              </section>
            )}

            {displayStatus === 'WAITING' && (
              <section
                role="status"
                className="space-y-4 rounded-2xl border border-champagne/40 bg-white p-6 text-center shadow-sm sm:p-8"
              >
                <Clock className="mx-auto h-10 w-10 text-champagne-ink" aria-hidden="true" />
                <h2 className="font-headline text-2xl font-semibold text-primary">
                  Still waiting
                </h2>
                <p className="text-sm text-on-surface-variant">
                  This waitlist entry does not currently have an active seat offer.
                </p>
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
