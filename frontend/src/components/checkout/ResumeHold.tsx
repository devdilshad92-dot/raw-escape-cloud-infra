import { useState, type FormEvent } from 'react';
import { Clock } from 'lucide-react';
import { fetchBookingByReference } from '../../services/bookingApi';
import type { BookingReservation } from '../../types/booking';

interface Props {
  batchId: string;
  reference: string;
  onResume: (booking: BookingReservation) => void;
  onDismiss: () => void;
}

export function ResumeHold({ batchId, reference, onResume, onDismiss }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function resume(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const email = String(new FormData(event.currentTarget).get('email')).trim();
    setBusy(true);
    setError('');
    try {
      const booking = await fetchBookingByReference(reference, { email });
      if (booking.batch.id !== batchId || booking.publicReference !== reference) {
        setError('This reservation belongs to a different departure.');
        return;
      }
      onResume(booking);
    } catch {
      setError('We couldn’t retrieve your hold. Check your booking email and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="resume-heading" className="mx-auto w-full max-w-xl overflow-hidden rounded-2xl border border-champagne bg-surface shadow-sm">
      <header className="bg-pine-gradient p-6 text-white sm:p-8">
        <div className="mb-3 flex items-center gap-2 text-sm font-medium">
          <Clock size={18} aria-hidden /> Return to checkout
        </div>
        <h2 id="resume-heading" className="font-headline text-headline-md">Pick up where you left off</h2>
        <p className="mt-2 text-sm leading-6">Enter your booking email to check your seat hold before paying.</p>
      </header>
      <form onSubmit={resume} className="grid gap-4 p-6 sm:p-8">
        <label className="grid gap-2 font-label text-label-lg">
          Booking email
          <input type="email" name="email" required autoComplete="email" disabled={busy}
            className="min-h-12 rounded-lg border border-outline bg-surface px-4 text-base focus-visible:ring-2 focus-visible:ring-primary" />
        </label>
        {error && <p role="alert" className="text-error">{error}</p>}
        <button disabled={busy} className="min-h-12 rounded-lg bg-primary px-4 font-semibold text-on-primary disabled:opacity-60">
          {busy ? 'Checking your hold…' : 'Resume reservation'}
        </button>
        <button type="button" disabled={busy} onClick={onDismiss}
          className="min-h-11 text-sm font-semibold text-primary underline underline-offset-4">
          Book for another traveler
        </button>
      </form>
    </section>
  );
}
