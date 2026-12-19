import { Copy, MessageCircle } from 'lucide-react';
import { useState } from 'react';
import { markPaymentLinkShared } from '../../services/deskApi';
import type { AdminBookingSummary } from '../../types/admin';
import { openWhatsAppAfter } from '../../utils/messageTemplates';
import {
  canSharePaymentLink,
  paymentLinkWhatsAppUrl,
  rosterShareUrl,
} from '../../utils/rosterLink';
import { formatInr } from '../../utils/tripPackages';

interface PaymentLinkControlProps {
  booking: AdminBookingSummary;
  tripTitle: string | null;
  dateRange: string | null;
  /** null while unknown: nothing is offered or claimed. */
  razorpayConfigured: boolean | null;
  paymentsPaused?: boolean;
  getToken: () => Promise<string | null>;
  onShared?: () => void;
}

/**
 * Offers "Send payment link" (WhatsApp + audit log) and "Copy link" when a booking has a
 * balance due and its status allows online balance payment. Explains clearly when Razorpay
 * is not set up instead of sending a dead link. Never marks anything as paid.
 */
export function PaymentLinkControl({
  booking,
  tripTitle,
  dateRange,
  razorpayConfigured,
  paymentsPaused = false,
  getToken,
  onShared,
}: PaymentLinkControlProps) {
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  if (razorpayConfigured === null || !canSharePaymentLink(booking)) {
    return null;
  }

  if (!razorpayConfigured) {
    return (
      <div
        role="status"
        className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900"
      >
        Online payment is not set up. Configure Razorpay keys on the server to share payment links.
      </div>
    );
  }

  if (paymentsPaused) {
    return (
      <div
        role="status"
        className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900"
      >
        Online payments are paused, so payment links would not work. Record an offline payment, or
        resume online payments in Bookings.
      </div>
    );
  }

  const handleSend = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const url = paymentLinkWhatsAppUrl(booking, tripTitle, dateRange);
    try {
      await openWhatsAppAfter(url, async () => {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired.');
        await markPaymentLinkShared(token, booking.id);
      });
      setMessage('WhatsApp opened. Send the message there.');
      onShared?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send payment link.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    setError(null);
    try {
      await navigator.clipboard.writeText(rosterShareUrl(booking));
      setCopied(true);
    } catch {
      setCopied(false);
      setError('Copy failed. Long-press the booking link to copy it.');
    }
  };

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleSend()}
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-admin-green-700 px-3 text-sm font-semibold text-white disabled:opacity-50"
        >
          <MessageCircle className="h-4 w-4" aria-hidden="true" />
          <span>
            {busy ? 'Opening…' : `Send payment link (${formatInr(booking.balanceDueInr ?? 0)})`}
          </span>
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleCopy()}
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-gray-900 disabled:opacity-50"
        >
          <Copy className="h-4 w-4" aria-hidden="true" />
          <span>{copied ? 'Link copied' : 'Copy link'}</span>
        </button>
      </div>
      {message && (
        <p role="status" className="text-xs font-medium text-admin-green-700">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs font-medium text-rose-700">
          {error}
        </p>
      )}
    </div>
  );
}
