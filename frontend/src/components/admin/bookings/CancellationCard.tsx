import { useState } from 'react';
import { useAdminAction } from '../../../hooks/useAdminAction';
import { initiateAdminRefund } from '../../../services/adminCmsApi';
import { issueTravelCredit, returnMovedMoney } from '../../../services/bookingChangesApi';
import { recordAdminOfflineRefund } from '../../../services/productivityApi';
import type { AdminBookingSummary } from '../../../types/admin';
import type { BookingCancellation } from '../../../types/bookingChanges';
import type { OfflineRefundMethod } from '../../../types/productivity';
import { formatDateTimeIst } from '../../../utils/batchLifecycle';
import { formatPaise } from '../../../utils/financeLedger';
import {
  Alert,
  Badge,
  Figure,
  INSIGHT_BTN,
  INSIGHT_INPUT,
  INSIGHT_LABEL,
  INSIGHT_PRIMARY,
  MessageDraft,
} from '../insights/InsightParts';

type Way = 'ONLINE' | OfflineRefundMethod | 'CREDIT' | 'FIRST_BOOKING';

const WAYS: Array<[Way, string]> = [
  ['UPI', 'Already sent by UPI'],
  ['CASH', 'Already given in cash'],
  ['BANK_TRANSFER', 'Already sent by bank transfer'],
  ['ONLINE', 'Refund through Razorpay'],
  ['CREDIT', 'Give travel credit'],
  ['FIRST_BOOKING', 'Send back to the booking it came from'],
];

interface CancellationCardProps {
  booking: AdminBookingSummary;
  cancellation: BookingCancellation;
  canReturnMoney: boolean;
  creditEnabled: boolean;
  getToken: () => Promise<string | null>;
  onDone: (message: string) => void;
}

/** One cancellation: what it cost, what was returned, and the ways to return the rest. */
export function CancellationCard({
  booking,
  cancellation: c,
  canReturnMoney,
  creditEnabled,
  getToken,
  onDone,
}: CancellationCardProps) {
  const action = useAdminAction(getToken);
  const [open, setOpen] = useState(false);
  const [way, setWay] = useState<Way>('UPI');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [agreed, setAgreed] = useState(false);
  const paise = Math.round(Number(amount) * 100);
  const fixedAmount = way === 'FIRST_BOOKING';

  const submit = () =>
    void action.run(async (token) => {
      const key = action.keyFor([c.id, way, paise, reference]);
      const reason = `Cancellation: ${c.reason}`.slice(0, 255);
      let done = `${formatPaise(paise)} refund recorded.`;
      if (way === 'ONLINE') {
        const refund = await initiateAdminRefund(
          token,
          booking.id,
          { amountPaise: paise, reason, cancellationId: c.id },
          key,
        );
        done = `Refund ${refund.status.toLowerCase()}: ${formatPaise(refund.amountPaise)}.`;
      } else if (way === 'CREDIT') {
        await issueTravelCredit(
          token,
          booking.id,
          { cancellationId: c.id, amountPaise: paise, note: reference.trim() || null },
          key,
        );
        done = `${formatPaise(paise)} travel credit given.`;
      } else if (way === 'FIRST_BOOKING') {
        const sent = await returnMovedMoney(token, booking.id, c.id);
        done = `${formatPaise(sent.returnedPaise)} went back to ${sent.sourceReference}. Refund the customer there.`;
      } else {
        await recordAdminOfflineRefund(
          token,
          booking.id,
          {
            amountInr: String(paise / 100),
            method: way,
            reference: reference.trim() || null,
            reason,
            cancellationId: c.id,
          },
          key,
        );
      }
      action.clearKey();
      setOpen(false);
      onDone(done);
    });

  const firstName = booking.leadName.trim().split(/\s+/)[0] || 'there';
  const message =
    `Hi ${firstName}, we have cancelled ${c.seats} seat(s) on your booking ${booking.publicReference}.` +
    (c.chargeInr > 0 ? ` The cancellation charge is ₹${c.chargeInr.toLocaleString('en-IN')}.` : '') +
    (c.refundablePaise === 0
      ? ' There is no amount to return.'
      : c.outstandingPaise > 0
        ? ` We will return ${formatPaise(c.outstandingPaise)}.`
        : c.creditedPaise > 0
          ? ` ${formatPaise(c.creditedPaise)} is kept as travel credit for you.`
          : '');

  return (
    <li className="flex flex-col gap-3 rounded-2xl border border-admin-gray-200 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-admin-gray-900">
            {c.wholeBooking ? 'Whole booking' : `${c.seats} seat(s)`} cancelled
          </p>
          <p className="break-words text-xs text-admin-gray-500">
            {formatDateTimeIst(c.createdAt)} · {c.reason}
          </p>
        </div>
        <Badge tone={c.outstandingPaise > 0 ? 'warn' : 'good'}>
          {c.outstandingPaise > 0 ? 'Money to return' : 'Settled'}
        </Badge>
      </div>
      <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
        <Figure label="Charge" value={`₹${c.chargeInr.toLocaleString('en-IN')}`} />
        <Figure label="Refunded" value={formatPaise(c.refundedPaise)} />
        <Figure label="On its way" value={formatPaise(c.pendingPaise)} />
        <Figure label="Credit or moved" value={formatPaise(c.creditedPaise)} />
        <Figure label="Still to return" value={formatPaise(c.outstandingPaise)} />
      </dl>
      <div className="flex flex-wrap gap-2">
        {canReturnMoney && c.outstandingPaise > 0 && !open && (
          <button
            type="button"
            onClick={() => {
              setAmount(String(c.outstandingPaise / 100));
              setOpen(true);
            }}
            className={INSIGHT_BTN}
          >
            Return money
          </button>
        )}
        <MessageDraft phone={booking.leadPhone} text={message} label={booking.leadName} />
      </div>
      {open && (
        <form
          aria-label="Return money"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="flex flex-col gap-3 rounded-xl bg-admin-gray-50 p-3"
        >
          <label className="flex flex-col gap-1">
            <span className={INSIGHT_LABEL}>How</span>
            <select
              value={way}
              onChange={(e) => {
                setWay(e.target.value as Way);
                setAgreed(false);
              }}
              className={INSIGHT_INPUT}
            >
              {WAYS.filter(([value]) => value !== 'CREDIT' || creditEnabled).map(
                ([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ),
              )}
            </select>
          </label>
          {!fixedAmount && (
            <label className="flex flex-col gap-1">
              <span className={INSIGHT_LABEL}>Amount (₹)</span>
              <input
                type="number"
                inputMode="decimal"
                required
                min={way === 'CREDIT' ? 1 : 0.01}
                max={c.outstandingPaise / 100}
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className={INSIGHT_INPUT}
              />
            </label>
          )}
          {way !== 'ONLINE' && !fixedAmount && (
            <label className="flex flex-col gap-1">
              <span className={INSIGHT_LABEL}>
                {way === 'CREDIT' ? 'Note (optional)' : 'Reference (optional)'}
              </span>
              <input
                maxLength={120}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                className={INSIGHT_INPUT}
              />
            </label>
          )}
          <label className="flex min-h-[44px] items-start gap-3 py-1 text-sm text-admin-gray-900">
            <input
              type="checkbox"
              required
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 rounded border-admin-gray-300 text-admin-green-700"
            />
            {way === 'CREDIT'
              ? 'The customer agreed to credit instead of a refund.'
              : way === 'ONLINE'
                ? 'Send this refund now. It cannot be undone.'
                : way === 'FIRST_BOOKING'
                  ? 'This money was paid on another booking.'
                  : 'The customer has this money.'}
          </label>
          {action.error && <Alert>{action.error}</Alert>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={action.busy || !agreed} className={INSIGHT_PRIMARY}>
              {action.busy ? 'Saving…' : 'Confirm'}
            </button>
            <button type="button" onClick={() => setOpen(false)} className={INSIGHT_BTN}>
              Close
            </button>
          </div>
        </form>
      )}
    </li>
  );
}
