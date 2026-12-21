import { useState } from 'react';
import {
  createPaymentOrder,
  fetchBookingByReference,
  verifyRazorpayPayment,
} from '../../services/bookingApi';
import { openRazorpayCheckout } from '../../services/razorpayCheckout';
import type { BookingReservation } from '../../types/booking';

interface Props {
  booking: BookingReservation;
  auth: { email?: string; token?: string | null };
  siteTitle?: string | null;
  onUpdated: (booking: BookingReservation) => void;
}

type Phase = 'idle' | 'opening' | 'verifying' | 'pending' | 'failed';

/**
 * Pays for an existing seat reservation (for example one accepted from a waitlist offer).
 * Only the server's verification confirms the booking; the gateway callback alone does not.
 */
export function ReservationPaymentButton({
  booking,
  auth,
  siteTitle,
  onUpdated,
}: Props) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const busy = phase === 'opening' || phase === 'verifying';

  const pay = async () => {
    setPhase('opening');
    setMessage(null);
    try {
      const order = await createPaymentOrder(booking.publicReference, auth);
      const opened = await openRazorpayCheckout(
        {
          key: order.keyId,
          amount: order.amountPaise,
          currency: order.currency,
          name: siteTitle || 'Raw Escape',
          description: `${booking.publicReference} (${booking.seatCount} seats)`,
          order_id: order.orderId,
          prefill: {
            name: booking.leadName,
            email: booking.leadEmail,
            contact: booking.leadPhone,
          },
          theme: { color: '#0B1F17' },
          handler: async (gateway) => {
            setPhase('verifying');
            setMessage('Checking your payment with Raw Escape…');
            try {
              const verified = await verifyRazorpayPayment(
                {
                  bookingReference: booking.publicReference,
                  razorpayOrderId: gateway.razorpay_order_id,
                  razorpayPaymentId: gateway.razorpay_payment_id,
                  razorpaySignature: gateway.razorpay_signature,
                },
                auth,
              );
              if (verified.bookingStatus === 'CONFIRMED') {
                onUpdated(
                  await fetchBookingByReference(booking.publicReference, auth),
                );
                setPhase('idle');
                setMessage(null);
                return;
              }
              if (verified.bookingStatus === 'PAYMENT_PENDING') {
                setPhase('pending');
                setMessage(
                  'Payment received; waiting for the bank to confirm. Do not pay again.',
                );
                return;
              }
              setPhase('failed');
              setMessage(
                `Payment status: ${verified.paymentStatus}. Please try again.`,
              );
            } catch (err) {
              setPhase('failed');
              setMessage(
                err instanceof Error
                  ? err.message
                  : 'We could not check this payment.',
              );
            }
          },
          modal: {
            ondismiss: () => setPhase((p) => (p === 'opening' ? 'idle' : p)),
          },
        },
        (failure) => {
          setPhase('failed');
          setMessage(
            failure.error?.description || 'The payment did not go through.',
          );
        },
      );
      if (!opened) {
        setPhase('failed');
        setMessage('The payment window could not be opened. Please try again.');
      }
    } catch (err) {
      setPhase('failed');
      setMessage(
        err instanceof Error ? err.message : 'Unable to start the payment.',
      );
    }
  };

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => void pay()}
        disabled={busy || phase === 'pending'}
        className="inline-flex min-h-[48px] w-full items-center justify-center rounded-full bg-primary px-6 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
      >
        {busy ? 'Opening payment…' : 'Complete payment'}
      </button>
      {message && (
        <p
          role={phase === 'failed' ? 'alert' : 'status'}
          className={
            phase === 'failed'
              ? 'text-sm text-rose-700'
              : 'text-sm text-on-surface-variant'
          }
        >
          {message}
        </p>
      )}
    </div>
  );
}
