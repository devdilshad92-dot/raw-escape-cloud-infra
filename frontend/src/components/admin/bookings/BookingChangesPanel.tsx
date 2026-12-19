import { useCallback, useState } from 'react';
import { useAdminResource } from '../../../hooks/useAdminResource';
import { fetchBookingCredits, fetchCancellations } from '../../../services/bookingChangesApi';
import type { AdminBatch, AdminBookingSummary, AdminTrip } from '../../../types/admin';
import { isTravelling } from '../../../utils/bookingStatus';
import { Alert, Done, Empty, INSIGHT_BTN } from '../insights/InsightParts';
import { BookingCreditPanel } from './BookingCreditPanel';
import { CancellationCard } from './CancellationCard';
import { CancelSeatsForm } from './CancelSeatsForm';
import { GearHandoverPanel } from './GearHandoverPanel';
import { MoveSeatsForm } from './MoveSeatsForm';

interface BookingChangesPanelProps {
  booking: AdminBookingSummary;
  batches: AdminBatch[];
  trips: AdminTrip[];
  getToken: () => Promise<string | null>;
  /** Cancel and move seats (operations). */
  canChange: boolean;
  /** See cancellations and travel credit (operations and finance). */
  canSeeMoney: boolean;
  canReturnMoney: boolean;
  canRecordGear: boolean;
  onChanged: () => Promise<void> | void;
}

/** Cancel or move some of a group, return the money, use credit, and record gear. */
export function BookingChangesPanel({
  booking,
  batches,
  trips,
  getToken,
  canChange,
  canSeeMoney,
  canReturnMoney,
  canRecordGear,
  onChanged,
}: BookingChangesPanelProps) {
  const [form, setForm] = useState<'cancel' | 'move' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const loadCancellations = useCallback(
    (token: string, signal?: AbortSignal) => fetchCancellations(token, booking.id, signal),
    [booking.id],
  );
  const loadCredits = useCallback(
    (token: string, signal?: AbortSignal) => fetchBookingCredits(token, booking.id, signal),
    [booking.id],
  );
  const cancellations = useAdminResource(getToken, loadCancellations, canSeeMoney);
  const credits = useAdminResource(getToken, loadCredits, canSeeMoney);

  const done = (text: string) => {
    setForm(null);
    setMessage(text);
    if (canSeeMoney) {
      void cancellations.reload();
      void credits.reload();
    }
    void onChanged();
  };

  return (
    <div className="flex flex-col gap-4">
      {message && <Done>{message}</Done>}
      {canChange && isTravelling(booking.status) && (
        <section aria-label="Change the group" className="studio-card flex flex-col gap-3">
          {form === 'cancel' ? (
            <CancelSeatsForm
              booking={booking}
              getToken={getToken}
              onClose={() => setForm(null)}
              onDone={done}
            />
          ) : form === 'move' ? (
            <MoveSeatsForm
              booking={booking}
              batches={batches}
              trips={trips}
              getToken={getToken}
              onClose={() => setForm(null)}
              onDone={done}
            />
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setMessage(null);
                  setForm('cancel');
                }}
                className={INSIGHT_BTN}
              >
                Cancel seats
              </button>
              <button
                type="button"
                onClick={() => {
                  setMessage(null);
                  setForm('move');
                }}
                className={INSIGHT_BTN}
              >
                Move seats
              </button>
            </div>
          )}
        </section>
      )}
      {cancellations.error && <Alert>{cancellations.error}</Alert>}
      {credits.error && <Alert>{credits.error}</Alert>}
      {canSeeMoney && cancellations.data && (
        <section aria-label="Cancellations" className="studio-card flex flex-col gap-3">
          <h3 className="text-sm font-semibold text-admin-gray-900">Cancellations</h3>
          {cancellations.data.length === 0 ? (
            <Empty>No seats have been cancelled.</Empty>
          ) : (
            <ul className="flex flex-col gap-3">
              {cancellations.data.map((c) => (
                <CancellationCard
                  key={c.id}
                  booking={booking}
                  cancellation={c}
                  canReturnMoney={canReturnMoney}
                  creditEnabled={Boolean(credits.data?.enabled)}
                  getToken={getToken}
                  onDone={done}
                />
              ))}
            </ul>
          )}
        </section>
      )}
      {canSeeMoney && credits.data && (
        <BookingCreditPanel
          bookingId={booking.id}
          credits={credits.data}
          getToken={getToken}
          onDone={done}
        />
      )}
      {canRecordGear && (
        <GearHandoverPanel bookingId={booking.id} getToken={getToken} />
      )}
    </div>
  );
}
