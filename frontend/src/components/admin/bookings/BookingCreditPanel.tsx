import { useState } from 'react';
import { useAdminAction } from '../../../hooks/useAdminAction';
import { redeemTravelCredit, restoreTravelCredit } from '../../../services/bookingChangesApi';
import type { BookingCredits, TravelCredit } from '../../../types/bookingChanges';
import { formatIsoDate } from '../../../utils/batchLifecycle';
import { formatPaise } from '../../../utils/financeLedger';
import { Alert, INSIGHT_BTN, INSIGHT_INPUT, INSIGHT_LABEL } from '../insights/InsightParts';

interface BookingCreditPanelProps {
  bookingId: string;
  credits: BookingCredits;
  getToken: () => Promise<string | null>;
  onDone: (message: string) => void;
}

export function BookingCreditPanel({
  bookingId,
  credits,
  getToken,
  onDone,
}: BookingCreditPanelProps) {
  const action = useAdminAction(getToken);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const most = (c: TravelCredit) =>
    Math.min(Math.floor(c.availablePaise / 100), credits.balanceDueInr);

  if (!credits.applied.length && !credits.usable.length && !credits.issued.length) return null;
  return (
    <section aria-label="Travel credit" className="studio-card flex flex-col gap-3">
      <h3 className="text-sm font-semibold text-admin-gray-900">Travel credit</h3>
      {action.error && <Alert>{action.error}</Alert>}
      <ul className="flex flex-col gap-3 text-sm">
        {credits.applied.map((use) => (
          <li key={use.creditId} className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {formatPaise(use.amountPaise)} used from {use.code}
            </span>
            <button
              type="button"
              disabled={action.busy}
              aria-label={`Take credit ${use.code} off this booking`}
              onClick={() =>
                void action.run(async (token) => {
                  await restoreTravelCredit(token, bookingId, use.creditId);
                  onDone('Credit returned to the customer.');
                })
              }
              className={INSIGHT_BTN}
            >
              Take off
            </button>
          </li>
        ))}
        {credits.usable
          .filter((c) => most(c) > 0)
          .map((credit) => {
            const value = amounts[credit.id] ?? String(most(credit));
            return (
              <li key={credit.id}>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void action.run(async (token) => {
                      const amount = Number(value);
                      await redeemTravelCredit(
                        token,
                        bookingId,
                        credit.id,
                        amount,
                        action.keyFor([bookingId, credit.id, amount]),
                      );
                      action.clearKey();
                      onDone(`₹${amount.toLocaleString('en-IN')} credit used on this booking.`);
                    });
                  }}
                  className="flex flex-wrap items-end gap-2 rounded-xl bg-admin-gray-50 p-3"
                >
                  <label className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
                    <span className={INSIGHT_LABEL}>
                      {credit.code}: {formatPaise(credit.availablePaise)} until{' '}
                      {formatIsoDate(credit.expiresOn)}. Use (₹)
                    </span>
                    <input
                      type="number"
                      inputMode="numeric"
                      required
                      min={1}
                      max={most(credit)}
                      value={value}
                      onChange={(e) => setAmounts({ ...amounts, [credit.id]: e.target.value })}
                      className={INSIGHT_INPUT}
                    />
                  </label>
                  <button type="submit" disabled={action.busy} className={INSIGHT_BTN}>
                    Use credit
                  </button>
                </form>
              </li>
            );
          })}
        {credits.issued.map((credit) => (
          <li key={`issued-${credit.id}`} className="text-admin-gray-600">
            {credit.code}: {formatPaise(credit.issuedPaise)} given from this booking,{' '}
            {formatPaise(credit.availablePaise)} left ({credit.status.toLowerCase()}).
          </li>
        ))}
      </ul>
    </section>
  );
}
