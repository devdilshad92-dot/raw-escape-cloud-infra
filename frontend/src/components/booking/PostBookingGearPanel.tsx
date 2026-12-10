import { useState } from 'react';
import { createAddonOrder, fetchBookingByReference, verifyAddonPayment } from '../../services/bookingApi';
import { openRazorpayCheckout } from '../../services/razorpayCheckout';
import type { BookingReservation } from '../../types/booking';
import type { GearItem, PostBookingAddons } from '../../types/landing';
import { addonsTotal, estimateGearAddons, gearSelections, type GearQuantities } from '../../utils/gear';
import { formatInr } from '../../utils/tripPackages';
import { GearAddonSelector } from '../checkout/GearAddonSelector';

interface PostBookingGearPanelProps {
  booking: BookingReservation;
  config: PostBookingAddons;
  gearItems: GearItem[];
  auth: { email?: string; token?: string | null };
  siteTitle?: string | null;
  onBookingUpdated: (booking: BookingReservation) => void;
}

type Phase = 'idle' | 'creating' | 'paying' | 'verifying';

/**
 * Lets a traveller with a confirmed booking add gear before departure. The gear is added
 * by the server only after Razorpay reports the payment captured; this panel never treats
 * the checkout callback alone as success.
 */
export function PostBookingGearPanel({
  booking,
  config,
  gearItems,
  auth,
  siteTitle,
  onBookingUpdated,
}: PostBookingGearPanelProps) {
  const [quantities, setQuantities] = useState<GearQuantities>({});
  const [phase, setPhase] = useState<Phase>('idle');
  const [message, setMessage] = useState<{ tone: 'success' | 'info' | 'error'; text: string } | null>(
    null,
  );

  const selections = gearSelections(gearItems, quantities);
  const total = addonsTotal(estimateGearAddons(gearItems, selections));
  const busy = phase !== 'idle';

  const finish = (tone: 'success' | 'info' | 'error', text: string) => {
    setPhase('idle');
    setMessage({ tone, text });
  };

  const handlePay = async () => {
    if (selections.length === 0 || busy) return;
    setPhase('creating');
    setMessage(null);
    try {
      const order = await createAddonOrder(booking.publicReference, selections, auth);
      setPhase('paying');
      const opened = await openRazorpayCheckout(
        {
          key: order.keyId,
          amount: order.amountPaise,
          currency: order.currency,
          name: siteTitle ?? 'Booking',
          description: `${booking.batch.tripTitle} • gear`,
          order_id: order.orderId,
          prefill: { name: booking.leadName, email: booking.leadEmail, contact: booking.leadPhone },
          theme: { color: '#0B1F17' },
          handler: async (response) => {
            setPhase('verifying');
            try {
              const result = await verifyAddonPayment(
                booking.publicReference,
                {
                  razorpayOrderId: response.razorpay_order_id,
                  razorpayPaymentId: response.razorpay_payment_id,
                  razorpaySignature: response.razorpay_signature,
                },
                auth,
              );
              if (!result.addonsApplied) {
                finish(
                  'info',
                  'Payment received. We are waiting for the payment provider to confirm it; ' +
                    'refresh this page in a minute. You will not be charged twice.',
                );
                return;
              }
              setQuantities({});
              try {
                onBookingUpdated(await fetchBookingByReference(booking.publicReference, auth));
              } catch {
                // The gear is saved; the pass refreshes on the next visit.
              }
              finish('success', config.successMessage);
            } catch (err) {
              finish('error', err instanceof Error ? err.message : 'Unable to verify the payment.');
            }
          },
          modal: {
            ondismiss: () => setPhase((current) => (current === 'paying' ? 'idle' : current)),
          },
        },
        (event) =>
          finish('error', event.error?.description ?? 'The payment did not go through. Please try again.'),
      );
      if (!opened) {
        finish('error', 'Unable to open the payment window. Check your connection and try again.');
      }
    } catch (err) {
      finish('error', err instanceof Error ? err.message : 'Unable to start the gear payment.');
    }
  };

  return (
    <section
      aria-labelledby="post-booking-gear-heading"
      className="rounded-xl border border-outline-variant bg-surface-container-low p-3.5 sm:p-gutter-lg flex flex-col gap-gutter-md"
    >
      <div className="flex flex-col gap-1">
        <h2 id="post-booking-gear-heading" className="font-headline text-title-lg text-on-surface">
          {config.heading}
        </h2>
        {config.description && (
          <p className="font-body text-body-md text-on-surface-variant">{config.description}</p>
        )}
      </div>

      <GearAddonSelector
        items={gearItems}
        quantities={quantities}
        disabled={busy}
        onChange={(key, quantity) => setQuantities((curr) => ({ ...curr, [key]: quantity }))}
        heading="Choose gear"
        note="Prices are per item for the whole trip."
        headingId="post-booking-gear-choose"
      />

      <button
        type="button"
        onClick={handlePay}
        disabled={selections.length === 0 || busy}
        className="min-h-[48px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-primary/90 transition-colors disabled:cursor-not-allowed disabled:opacity-50"
      >
        {phase === 'creating'
          ? 'Starting payment…'
          : phase === 'verifying'
            ? 'Confirming payment…'
            : total > 0
              ? `${config.payLabel} · ${formatInr(total)}`
              : config.payLabel}
      </button>

      {message && (
        <p
          role={message.tone === 'error' ? 'alert' : 'status'}
          className={`font-body text-body-md ${
            message.tone === 'error'
              ? 'text-error'
              : message.tone === 'success'
                ? 'text-success'
                : 'text-on-surface-variant'
          }`}
        >
          {message.text}
        </p>
      )}
    </section>
  );
}
