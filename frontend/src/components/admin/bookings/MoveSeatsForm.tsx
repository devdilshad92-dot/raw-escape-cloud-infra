import { useMemo, useState } from 'react';
import { useAdminAction } from '../../../hooks/useAdminAction';
import { confirmMove, previewMove } from '../../../services/bookingChangesApi';
import type { AdminBatch, AdminBookingSummary, AdminTrip } from '../../../types/admin';
import type { MoveInput, MoveQuote, SeatChoice } from '../../../types/bookingChanges';
import { formatIsoDate, todayIst } from '../../../utils/batchLifecycle';
import { formatPaise } from '../../../utils/financeLedger';
import { seatsChosen } from '../../../utils/seatChoice';
import { formatInr } from '../../../utils/tripPackages';
import {
  Alert,
  Figure,
  INSIGHT_BTN,
  INSIGHT_INPUT,
  INSIGHT_LABEL,
  INSIGHT_PRIMARY,
} from '../insights/InsightParts';
import { SeatPicker } from './SeatPicker';

interface MoveSeatsFormProps {
  booking: AdminBookingSummary;
  batches: AdminBatch[];
  trips: AdminTrip[];
  getToken: () => Promise<string | null>;
  onClose: () => void;
  onDone: (message: string) => void;
}

const freeSeats = (b: AdminBatch) =>
  b.seatsLeft ?? Math.max(0, b.totalSeats - b.bookedSeats - b.reservedSeats);

export function MoveSeatsForm({
  booking,
  batches,
  trips,
  getToken,
  onClose,
  onDone,
}: MoveSeatsFormProps) {
  const action = useAdminAction(getToken);
  const [seats, setSeats] = useState<SeatChoice>({ travelerIds: [], unnamedSeats: 0 });
  const [target, setTarget] = useState('');
  const [fare, setFare] = useState('');
  const [reason, setReason] = useState('');
  const [quote, setQuote] = useState<MoveQuote | null>(null);

  const chosen = seatsChosen(seats);
  const targets = useMemo(() => {
    const titles = new Map(trips.map((t) => [t.id, t.title]));
    const today = todayIst();
    return batches
      .filter((b) => b.id !== booking.batchId && b.status === 'OPEN' && b.startDate >= today)
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
      .map((b) => ({ batch: b, title: titles.get(b.tripId) ?? 'Trek' }));
  }, [batches, trips, booking.batchId]);

  const edit = (apply: () => void) => {
    apply();
    setQuote(null);
  };
  const input = (): MoveInput => ({
    ...seats,
    targetBatchId: target,
    newFareInr: fare === '' ? null : Number(fare),
  });

  const confirm = () => {
    if (!quote) return;
    const body = input();
    void action.run(async (token) => {
      const result = await confirmMove(
        token,
        booking.id,
        body,
        quote,
        reason.trim(),
        action.keyFor([body, reason, quote.newFareInr, quote.movedPaise]),
      );
      action.clearKey();
      onDone(
        result.newReference
          ? `${result.seats} seat(s) moved to the new booking ${result.newReference}.`
          : `The whole booking moved to ${quote.targetBatchCode}.`,
      );
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <SeatPicker
        booking={booking}
        value={seats}
        onChange={(next) => edit(() => setSeats(next))}
        legend="Who is moving?"
      />
      <label className="flex flex-col gap-1">
        <span className={INSIGHT_LABEL}>New departure</span>
        <select
          value={target}
          onChange={(e) => edit(() => setTarget(e.target.value))}
          className={INSIGHT_INPUT}
        >
          <option value="">Choose a departure…</option>
          {targets.map(({ batch, title }) => (
            <option key={batch.id} value={batch.id} disabled={freeSeats(batch) < Math.max(1, chosen)}>
              {formatIsoDate(batch.startDate)} · {title} ({freeSeats(batch)} free)
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className={INSIGHT_LABEL}>
          Agreed price for the moved seats (₹). Leave empty to use the price on sale.
        </span>
        <input
          type="number"
          inputMode="numeric"
          min={0}
          value={fare}
          onChange={(e) => edit(() => setFare(e.target.value))}
          className={INSIGHT_INPUT}
        />
      </label>
      {quote && (
        <div className="flex flex-col gap-3 rounded-2xl border border-admin-gray-200 bg-admin-gray-50 p-3">
          <p className="text-sm font-semibold text-admin-gray-900">
            {quote.targetTripTitle}, {formatIsoDate(quote.targetStartDate)}
          </p>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <Figure label="Price now" value={formatInr(quote.oldFareInr)} />
            <Figure label="New price" value={formatInr(quote.newFareInr)} />
            <Figure label="Paid money that moves" value={formatPaise(quote.movedPaise)} />
            <Figure label="Left to pay after" value={formatInr(quote.movedBalanceDueInr)} />
          </dl>
          {quote.overpaidPaise > 0 && (
            <p className="text-sm text-warning">
              {formatPaise(quote.overpaidPaise)} is paid above the new price. Return it with a
              refund that keeps the seats.
            </p>
          )}
          {!quote.wholeBooking && (
            <p className="text-sm text-admin-gray-600">
              {quote.remainingSeats} seat(s) stay here, with{' '}
              {formatInr(quote.remainingBalanceDueInr)} left to pay.
              {quote.gearStays && ' Gear stays on this booking.'}
            </p>
          )}
          {quote.invoiceNeedsCorrection && (
            <p className="text-sm text-warning">
              An invoice was issued. Correct it in Payments after this.
            </p>
          )}
          <label className="flex flex-col gap-1">
            <span className={INSIGHT_LABEL}>Reason</span>
            <input
              minLength={3}
              maxLength={255}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className={INSIGHT_INPUT}
            />
          </label>
        </div>
      )}
      {action.error && <Alert>{action.error}</Alert>}
      <div className="flex flex-wrap gap-2">
        {quote ? (
          <button
            type="button"
            disabled={action.busy || reason.trim().length < 3}
            onClick={confirm}
            className={INSIGHT_PRIMARY}
          >
            {action.busy ? 'Moving…' : `Move ${quote.seats} seat(s)`}
          </button>
        ) : (
          <button
            type="button"
            disabled={action.busy || chosen === 0 || !target}
            onClick={() =>
              void action.run(async (token) =>
                setQuote(await previewMove(token, booking.id, input())),
              )
            }
            className={INSIGHT_PRIMARY}
          >
            {action.busy ? 'Working…' : 'Work out the price'}
          </button>
        )}
        <button type="button" onClick={onClose} className={INSIGHT_BTN}>
          Close
        </button>
      </div>
    </div>
  );
}
