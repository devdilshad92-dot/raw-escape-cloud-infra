import { useCallback, useEffect, useRef, useState } from 'react';
import {
  downloadSignedWaiver,
  fetchBookingWaivers,
  signWaiver,
  type BookingAuth,
} from '../../services/waiverApi';
import type { BookingReservation } from '../../types/booking';
import type { BookingWaivers } from '../../types/waiver';
import { WaiverTravelerList } from '../waiver/WaiverTravelerList';

interface BookingWaiverCardProps {
  booking: BookingReservation;
  auth: BookingAuth;
  /** Tells the page whether travellers sign a real waiver here. */
  onLoaded: (inUse: boolean) => void;
}

/** Each traveller signs the waiver from the booking page. Shows nothing while none is published. */
export function BookingWaiverCard({ booking, auth, onLoaded }: BookingWaiverCardProps) {
  const { email, token } = auth;
  const reference = booking.publicReference;
  const [data, setData] = useState<BookingWaivers | null>(null);
  const [error, setError] = useState<string | null>(null);
  const report = useRef(onLoaded);
  report.current = onLoaded;
  // Changing a name or age can undo a signature, so ask again.
  const people = JSON.stringify(booking.travelers.map((t) => [t.id, t.fullName, t.dob, t.age]));

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setError(null);
      try {
        const next = await fetchBookingWaivers(reference, { email, token }, signal);
        if (signal?.aborted) return;
        setData(next);
        report.current(Boolean(next.waiver));
      } catch (err) {
        if (!signal?.aborted) {
          setError(err instanceof Error ? err.message : 'Unable to load the waiver.');
        }
      }
    },
    [reference, email, token],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, people]);

  if (!error && !data?.waiver) return null;
  return (
    <section
      aria-labelledby="booking-waiver-heading"
      className="flex flex-col gap-gutter-md rounded-xl border border-outline-variant bg-surface-container-lowest p-4 sm:p-gutter-lg"
    >
      <div className="flex flex-col gap-1">
        <h2 id="booking-waiver-heading" className="font-headline text-title-lg text-on-surface">
          Trek waiver
        </h2>
        <p className="font-body text-body-md text-on-surface-variant">
          Every traveller signs before the trek. Share this page so each person can sign on their
          own phone.
        </p>
      </div>
      {error && (
        <div role="alert" className="flex flex-col items-start gap-2 text-error">
          <p className="font-body text-body-md">{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="min-h-[44px] rounded-lg border border-outline-variant px-4 font-label text-label-lg text-on-surface"
          >
            Try again
          </button>
        </div>
      )}
      {data?.waiver && (
        <WaiverTravelerList
          data={data}
          trekStart={booking.batch.startDate}
          sign={async (travelerId, input) =>
            setData(await signWaiver(reference, travelerId, input, { email, token }))
          }
          download={(travelerId) => downloadSignedWaiver(reference, travelerId, { email, token })}
        />
      )}
    </section>
  );
}
