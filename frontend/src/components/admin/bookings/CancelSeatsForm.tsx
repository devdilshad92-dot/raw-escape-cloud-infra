import { useState } from 'react';
import { useAdminAction } from '../../../hooks/useAdminAction';
import { confirmCancellation, previewCancellation } from '../../../services/bookingChangesApi';
import type { AdminBookingSummary } from '../../../types/admin';
import type {
  CancellationInput,
  CancellationKind,
  CancellationQuote,
  SeatChoice,
} from '../../../types/bookingChanges';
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

const KINDS: Array<[CancellationKind, string]> = [
  ['CUSTOMER', 'The customer cancelled'],
  ['OPERATOR', 'We cancelled'],
  ['WEATHER', 'Weather stopped the trek'],
  ['NO_SHOW', 'They did not arrive'],
];
const GEAR_STATUS: Record<string, string> = {
  NOT_ISSUED: 'not handed over',
  ISSUED: 'still with the customer',
  RETURNED: 'returned',
  DELIVERED: 'delivered',
};

interface CancelSeatsFormProps {
  booking: AdminBookingSummary;
  getToken: () => Promise<string | null>;
  onClose: () => void;
  onDone: (message: string) => void;
}

export function CancelSeatsForm({ booking, getToken, onClose, onDone }: CancelSeatsFormProps) {
  const action = useAdminAction(getToken);
  const [kind, setKind] = useState<CancellationKind>('CUSTOMER');
  const [seats, setSeats] = useState<SeatChoice>({ travelerIds: [], unnamedSeats: 0 });
  const [charge, setCharge] = useState('');
  const [gear, setGear] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [quote, setQuote] = useState<CancellationQuote | null>(null);

  // Any change makes the figures out of date, so they must be worked out again.
  const edit = (apply: () => void) => {
    apply();
    setQuote(null);
  };
  const gearOptions = quote?.gearToReview ?? [];
  const gearBack = quote?.cancelledGear ?? [];
  // When everyone cancels, the server already gives back all gear not handed over.
  const automatic = Boolean(quote?.wholeBooking) && kind !== 'NO_SHOW';
  const [knownGear, setKnownGear] = useState<CancellationQuote['gearToReview']>([]);

  const input = (): CancellationInput => ({
    ...seats,
    kind,
    chargeInr: charge === '' ? null : Number(charge),
    gear: knownGear
      .filter((g) => gear.includes(`${g.itemId}:${g.mode}`))
      .map((g) => ({ itemId: g.itemId, mode: g.mode, quantity: g.quantity })),
  });

  const work = () =>
    void action.run(async (token) => {
      const next = await previewCancellation(token, booking.id, input());
      setQuote(next);
      setKnownGear((prev) => [
        ...prev,
        ...next.gearToReview.filter(
          (g) => !prev.some((p) => p.itemId === g.itemId && p.mode === g.mode),
        ),
      ]);
    });

  const confirm = () => {
    if (!quote) return;
    const body = input();
    void action.run(async (token) => {
      const result = await confirmCancellation(
        token,
        booking.id,
        body,
        quote,
        reason.trim(),
        action.keyFor([body, reason, quote.newTotalInr, quote.refundablePaise]),
      );
      action.clearKey();
      onDone(
        `${result.cancellation.seats} seat(s) cancelled. ${formatPaise(
          result.cancellation.outstandingPaise,
        )} to return.`,
      );
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <SeatPicker
        booking={booking}
        value={seats}
        onChange={(next) => edit(() => setSeats(next))}
        legend="Who is not coming?"
      />
      <label className="flex flex-col gap-1">
        <span className={INSIGHT_LABEL}>What happened?</span>
        <select
          value={kind}
          onChange={(e) => edit(() => setKind(e.target.value as CancellationKind))}
          className={INSIGHT_INPUT}
        >
          {KINDS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className={INSIGHT_LABEL}>
          Cancellation charge (₹). Leave empty to follow the booking&apos;s refund policy.
        </span>
        <input
          type="number"
          inputMode="numeric"
          min={0}
          value={charge}
          onChange={(e) => edit(() => setCharge(e.target.value))}
          className={INSIGHT_INPUT}
        />
      </label>
      {knownGear.length > 0 && !automatic && (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-sm font-semibold text-admin-gray-900">
            Gear to take off the booking
          </legend>
          {knownGear.map((g) => {
            const id = `${g.itemId}:${g.mode}`;
            return (
              <label key={id} className="flex min-h-[44px] items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  checked={gear.includes(id)}
                  onChange={(e) =>
                    edit(() =>
                      setGear(e.target.checked ? [...gear, id] : gear.filter((x) => x !== id)),
                    )
                  }
                  className="h-5 w-5 shrink-0 rounded border-admin-gray-300 text-admin-green-700"
                />
                <span>
                  {g.name} × {g.quantity} ({g.mode.toLowerCase()},{' '}
                  {g.status ? GEAR_STATUS[g.status] : 'handover not recorded'})
                </span>
              </label>
            );
          })}
        </fieldset>
      )}
      {quote && (
        <div className="flex flex-col gap-3 rounded-2xl border border-admin-gray-200 bg-admin-gray-50 p-3">
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <Figure label={gearBack.length > 0 ? 'Value of seats and gear' : 'Value of these seats'} value={formatInr(quote.cancelledValueInr)} />
            <Figure label="Charge kept" value={formatInr(quote.chargeInr)} />
            <Figure label="Money to return" value={formatPaise(quote.refundablePaise)} />
            <Figure
              label={`New total for ${quote.remainingSeats} seat(s)`}
              value={formatInr(quote.newTotalInr)}
            />
          </dl>
          <p className="text-sm text-admin-gray-600">
            {quote.policyName && quote.refundPercent !== null
              ? `${quote.policyName}: ${quote.refundPercent}% refund on the trek price, ${quote.daysBefore} days before.`
              : `No refund policy applies to this booking. ${quote.daysBefore} days before departure.`}
          </p>
          {quote.needsManualCharge && (
            <p className="text-sm font-semibold text-warning">
              Enter the charge above, or 0 for a full refund, then work it out again.
            </p>
          )}
          {gearBack.length > 0 && (
            <div className="text-sm text-admin-gray-700">
              <p className="font-semibold">
                Gear given back: {formatInr(quote.gearValueInr ?? 0)}
                {quote.gearChargeInr === 0 ? ', refunded in full' : ''}
              </p>
              <ul className="list-disc pl-5">
                {gearBack.map((g) => (
                  <li key={`${g.itemId}:${g.mode}`}>
                    {g.name} × {g.quantity} ({g.status ? GEAR_STATUS[g.status] : 'handover not recorded'}
                    )
                  </li>
                ))}
              </ul>
              {gearBack.some((g) => !g.status) && (
                <p className="mt-1 text-warning">
                  If any of it was handed over, record that under Gear first.
                </p>
              )}
            </div>
          )}
          {gearOptions.length > 0 && (
            <p className="text-sm text-admin-gray-600">
              {automatic
                ? `Still charged: ${gearOptions.map((g) => `${g.name} × ${g.quantity}`).join(', ')}.`
                : 'Gear that is not ticked stays on the booking and is still charged.'}
            </p>
          )}
          {quote.wholeBooking && (
            <p className="text-sm font-semibold text-danger-ink">
              This cancels the whole booking and frees its seats.
            </p>
          )}
          {quote.invoiceNeedsCorrection && (
            <p className="text-sm text-warning">
              An invoice was issued. Correct it in Payments after this.
            </p>
          )}
          {!quote.needsManualCharge && (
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
          )}
        </div>
      )}
      {action.error && <Alert>{action.error}</Alert>}
      <div className="flex flex-wrap gap-2">
        {quote && !quote.needsManualCharge ? (
          <button
            type="button"
            disabled={action.busy || reason.trim().length < 3}
            onClick={confirm}
            className={INSIGHT_PRIMARY}
          >
            {action.busy ? 'Cancelling…' : `Cancel ${quote.seats} seat(s)`}
          </button>
        ) : (
          <button
            type="button"
            disabled={action.busy || seatsChosen(seats) === 0}
            onClick={work}
            className={INSIGHT_PRIMARY}
          >
            {action.busy ? 'Working…' : 'Work out the refund'}
          </button>
        )}
        <button type="button" onClick={onClose} className={INSIGHT_BTN}>
          Close
        </button>
      </div>
      <p className="text-xs text-admin-gray-500">
        Cancelling does not send any money. You return it as a separate step.
      </p>
    </div>
  );
}
