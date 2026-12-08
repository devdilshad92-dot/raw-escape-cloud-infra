import { useId, useState } from 'react';
import { joinBatchWaitlist } from '../../services/bookingApi';
import type { BatchAvailability } from '../../types/landing';

interface WaitlistFormProps {
  batch: BatchAvailability;
  /** Shown in the heading, e.g. "Batch #38". */
  batchLabel: string;
}

const INPUT_CLASS =
  'w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface';

/**
 * Sold-out batch waitlist sign-up. The server decides whether the batch can still take
 * sign-ups and sends a WhatsApp alert (with consent) when seats reopen.
 */
export function WaitlistForm({ batch, batchLabel }: WaitlistFormProps) {
  const headingId = useId();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [seats, setSeats] = useState('1');
  const [whatsappOptIn, setWhatsappOptIn] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joinedSeats, setJoinedSeats] = useState<number | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const seatsRequested = Number(seats);
    if (name.trim().length < 2) {
      setError('Enter your full name.');
      return;
    }
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError('Enter a valid email address.');
      return;
    }
    if (phone.trim().length < 7) {
      setError('Enter a phone number we can reach you on.');
      return;
    }
    if (!Number.isInteger(seatsRequested) || seatsRequested < 1 || seatsRequested > 20) {
      setError('Choose between 1 and 20 seats.');
      return;
    }

    setError(null);
    setIsSubmitting(true);
    try {
      const result = await joinBatchWaitlist(batch.id, {
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim(),
        seatsRequested,
        whatsappOptIn,
      });
      setJoinedSeats(result.seatsRequested);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to join the waitlist.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (joinedSeats !== null) {
    return (
      <div
        role="status"
        className="p-gutter-lg rounded-lg border border-primary bg-primary-container/30 flex flex-col gap-gutter-xs"
      >
        <p className="font-headline text-title-md text-on-surface">You&apos;re on the waitlist</p>
        <p className="font-body text-body-md text-on-surface-variant">
          We&apos;ll let you know if {joinedSeats} {joinedSeats === 1 ? 'seat opens' : 'seats open'}{' '}
          up on {batchLabel}. Seats go to whoever books first, so book soon after you hear from
          us.
        </p>
      </div>
    );
  }

  return (
    <form
      aria-labelledby={headingId}
      onSubmit={(e) => void handleSubmit(e)}
      noValidate
      className="p-gutter-lg rounded-lg border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-md"
    >
      <div className="flex flex-col gap-gutter-xs">
        <h3 id={headingId} className="font-headline text-title-md text-on-surface">
          Join the waitlist for {batchLabel}
        </h3>
        <p className="font-body text-body-sm text-on-surface-variant">
          This batch is full. Leave your details and we&apos;ll tell you if seats open up.
        </p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
        <label className="flex flex-col gap-1 font-label text-label-sm text-on-surface-variant">
          Full name
          <input
            type="text"
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={INPUT_CLASS}
          />
        </label>
        <label className="flex flex-col gap-1 font-label text-label-sm text-on-surface-variant">
          Email
          <input
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={INPUT_CLASS}
          />
        </label>
        <label className="flex flex-col gap-1 font-label text-label-sm text-on-surface-variant">
          Phone (WhatsApp)
          <input
            type="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className={INPUT_CLASS}
          />
        </label>
        <label className="flex flex-col gap-1 font-label text-label-sm text-on-surface-variant">
          Seats needed
          <input
            type="number"
            min={1}
            max={20}
            inputMode="numeric"
            value={seats}
            onChange={(e) => setSeats(e.target.value)}
            className={INPUT_CLASS}
          />
        </label>
      </div>
      <label className="inline-flex items-start gap-gutter-sm font-body text-body-sm text-on-surface">
        <input
          type="checkbox"
          checked={whatsappOptIn}
          onChange={(e) => setWhatsappOptIn(e.target.checked)}
          className="mt-1"
        />
        Send me a WhatsApp message when seats open up.
      </label>
      {error && (
        <p role="alert" className="font-body text-body-sm text-error">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={isSubmitting}
        className="self-start min-h-[44px] px-gutter-xl rounded-md bg-primary text-on-primary font-label text-label-lg disabled:opacity-60"
      >
        {isSubmitting ? 'Joining…' : 'Join Waitlist'}
      </button>
    </form>
  );
}
