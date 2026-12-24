import { Calendar, CheckCircle2, Clock, ShieldAlert } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { openRazorpayCheckout } from '../services/razorpayCheckout';
import {
  createShareOrder,
  resolveShareLink,
  verifySharePayment,
  type SharePaymentPublic,
} from '../services/sharePaymentsApi';
import { formatIsoDate } from '../utils/batchLifecycle';

const INVALID_MESSAGE =
  'This payment link is no longer valid. Ask the organiser for a new one.';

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

function formatRupees(amount: number): string {
  return `₹${amount.toLocaleString('en-IN')}`;
}

type Phase = 'idle' | 'opening' | 'verifying';

export function SharePaymentPage() {
  // Capture once so StrictMode re-effects still keep the token after stripping the hash.
  const [token] = useState<string>(() => readHashToken());
  const [loading, setLoading] = useState(Boolean(token));
  const [invalidMessage, setInvalidMessage] = useState<string | null>(
    token ? null : INVALID_MESSAGE,
  );
  const [share, setShare] = useState<SharePaymentPublic | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, []);

  // Only the newest server answer may update the page; an older one can arrive last.
  const requestSeq = useRef(0);
  const inFlight = useRef(false);

  const refreshShare = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) return;
      const seq = ++requestSeq.current;
      try {
        const data = await resolveShareLink(token, signal);
        if (seq !== requestSeq.current) return;
        setShare(data);
        setInvalidMessage(null);
      } catch (err) {
        if (signal?.aborted || seq !== requestSeq.current) return;
        setShare(null);
        setInvalidMessage(err instanceof Error ? err.message : INVALID_MESSAGE);
      }
    },
    [token],
  );

  const applyServerShare = (data: SharePaymentPublic) => {
    requestSeq.current += 1;
    setShare(data);
  };

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    setLoading(true);
    void refreshShare(controller.signal).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [token, refreshShare]);

  const handlePay = async () => {
    if (!token || !share || share.dueInr <= 0 || share.hasPendingPayment) return;
    if (inFlight.current) return;
    inFlight.current = true;
    const settle = async () => {
      await refreshShare();
      inFlight.current = false;
      setPhase('idle');
    };
    setPhase('opening');
    setActionError(null);
    try {
      const order = await createShareOrder(token);
      const opened = await openRazorpayCheckout(
        {
          key: order.keyId,
          amount: order.amountPaise,
          currency: order.currency,
          name: 'Raw Escape',
          description: `${share.tripTitle} (${share.label})`,
          order_id: order.orderId,
          theme: { color: '#0B1F17' },
          handler: async (gateway) => {
            setPhase('verifying');
            setActionError(null);
            try {
              const updated = await verifySharePayment(token, {
                razorpayOrderId: gateway.razorpay_order_id,
                razorpayPaymentId: gateway.razorpay_payment_id,
                razorpaySignature: gateway.razorpay_signature,
              });
              applyServerShare(updated);
              inFlight.current = false;
              setPhase('idle');
            } catch (err) {
              setActionError(
                err instanceof Error ? err.message : 'We could not check this payment yet.',
              );
              await settle();
            }
          },
          modal: {
            ondismiss: () => {
              void settle();
            },
          },
        },
        (failure) => {
          setActionError(failure.error?.description || 'The payment did not go through.');
          void settle();
        },
      );
      if (!opened) {
        setActionError('The payment window could not be opened. Please try again.');
        await settle();
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to start payment.');
      await settle();
    }
  };

  const busy = phase !== 'idle';

  return (
    <div className="min-h-screen bg-surface text-on-surface">
      <Helmet>
        <title>Pay Your Share | Raw Escape</title>
        <meta name="robots" content="noindex,nofollow" />
      </Helmet>

      <header className="border-b border-champagne/30 bg-white">
        <div className="mx-auto flex max-w-xl items-center justify-between px-4 py-4">
          <Link to="/" className="font-headline text-xl font-semibold text-primary">
            Raw Escape
          </Link>
          <span className="text-xs font-medium uppercase tracking-wider text-champagne-ink">
            Payment link
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-xl px-4 py-8 sm:py-12">
        {loading && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-2xl border border-champagne/30 bg-white p-8 text-center shadow-sm"
          >
            <p className="text-sm text-on-surface-variant">Checking your payment link…</p>
          </div>
        )}

        {!loading && invalidMessage && (
          <section
            role="alert"
            className="space-y-4 rounded-2xl border border-champagne/40 bg-white p-6 text-center shadow-sm sm:p-8"
          >
            <ShieldAlert className="mx-auto h-10 w-10 text-accent-ink" aria-hidden="true" />
            <h1 className="font-headline text-2xl font-semibold text-primary">Link invalid</h1>
            <p className="text-sm leading-relaxed text-on-surface-variant">{invalidMessage}</p>
          </section>
        )}

        {!loading && share && (
          <section className="space-y-5 rounded-2xl border border-champagne/40 bg-white p-5 shadow-sm sm:p-6">
            <div className="space-y-1.5">
              <p className="font-mono text-xs font-semibold uppercase tracking-wider text-champagne-ink">
                {share.batchCode}
              </p>
              <h1 className="font-headline text-2xl font-semibold text-primary sm:text-3xl">
                {share.tripTitle}
              </h1>
              <p className="flex items-center gap-2 text-sm text-on-surface-variant">
                <Calendar className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {formatIsoDate(share.startDate)} – {formatIsoDate(share.endDate)}
                </span>
              </p>
              <p className="text-sm font-medium text-on-surface">For {share.label}</p>
            </div>

            <dl className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-champagne/30 bg-surface px-3 py-2.5">
                <dt className="text-xs text-on-surface-variant">Amount</dt>
                <dd className="text-sm font-semibold tabular-nums text-on-surface">
                  {formatRupees(share.amountInr)}
                </dd>
              </div>
              <div className="rounded-xl border border-champagne/30 bg-surface px-3 py-2.5">
                <dt className="text-xs text-on-surface-variant">Paid</dt>
                <dd className="text-sm font-semibold tabular-nums text-emerald-800">
                  {formatRupees(share.paidInr)}
                </dd>
              </div>
              <div className="rounded-xl border border-champagne/30 bg-surface px-3 py-2.5">
                <dt className="text-xs text-on-surface-variant">Due</dt>
                <dd className="text-sm font-semibold tabular-nums text-accent-ink">
                  {formatRupees(share.dueInr)}
                </dd>
              </div>
            </dl>

            {actionError && (
              <p
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"
              >
                {actionError}
              </p>
            )}

            {share.dueInr === 0 ? (
              <div
                role="status"
                className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900"
              >
                <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
                <span>Nothing is due. Thank you!</span>
              </div>
            ) : share.hasPendingPayment ? (
              <div className="space-y-3">
                <div
                  role="status"
                  className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
                >
                  <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" aria-hidden="true" />
                  <span>
                    We are waiting for the bank to confirm your payment. Do not pay again.
                  </span>
                </div>
                <button
                  type="button"
                  disabled
                  className="inline-flex min-h-[48px] w-full items-center justify-center rounded-full bg-primary px-6 text-sm font-semibold text-white opacity-50"
                >
                  {`Pay ${formatRupees(share.dueInr)}`}
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handlePay()}
                className="inline-flex min-h-[48px] w-full items-center justify-center rounded-full bg-primary px-6 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
              >
                {phase === 'verifying'
                  ? 'Confirming payment…'
                  : phase === 'opening'
                    ? 'Opening payment…'
                    : `Pay ${formatRupees(share.dueInr)}`}
              </button>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
