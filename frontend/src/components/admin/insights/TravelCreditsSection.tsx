import { useState, type FormEvent } from 'react';
import { errorText, SESSION_EXPIRED, useAdminResource } from '../../../hooks/useAdminResource';
import { cancelTravelCredit, fetchTravelCredits } from '../../../services/bookingChangesApi';
import type { TravelCredit } from '../../../types/bookingChanges';
import { formatIsoDate } from '../../../utils/batchLifecycle';
import { formatPaise } from '../../../utils/financeLedger';
import {
  Alert,
  Badge,
  Empty,
  Figure,
  INSIGHT_BTN,
  INSIGHT_INPUT,
  INSIGHT_LABEL,
  InsightSection,
} from './InsightParts';

const TONE = { ACTIVE: 'good', USED: 'plain', EXPIRED: 'warn', CANCELLED: 'bad' } as const;

interface TravelCreditsSectionProps {
  getToken: () => Promise<string | null>;
  canCancel: boolean;
  onOpenBooking?: (bookingId: string) => void;
}

export function TravelCreditsSection({
  getToken,
  canCancel,
  onOpenBooking,
}: TravelCreditsSectionProps) {
  const { data, error, isLoading, reload } = useAdminResource(getToken, fetchTravelCredits);
  const [closing, setClosing] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const cancel = async (event: FormEvent, credit: TravelCredit) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error(SESSION_EXPIRED);
      await cancelTravelCredit(token, credit.id, reason.trim());
      setClosing(null);
      setReason('');
      await reload();
    } catch (err) {
      setActionError(errorText(err, 'Unable to cancel the credit.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <InsightSection
      title="Travel credit"
      description="Money customers chose to keep for a later trek. You owe it until it is used or expires."
      isLoading={isLoading}
      hasData={data !== null}
      error={error}
      onRefresh={() => void reload()}
    >
      {data && (
        <dl className="grid grid-cols-2 gap-3 rounded-2xl border border-admin-gray-200 bg-white p-4 text-sm lg:grid-cols-4">
          <Figure label="Owed now" value={formatPaise(data.liabilityPaise)} />
          <Figure label="Given" value={formatPaise(data.issuedPaise)} />
          <Figure label="Used" value={formatPaise(data.redeemedPaise)} />
          <Figure label="Expired" value={formatPaise(data.expiredPaise)} />
        </dl>
      )}
      {actionError && <Alert>{actionError}</Alert>}
      {data?.items.length === 0 && (
        <Empty>No travel credit has been given. You give it from a cancelled booking.</Empty>
      )}
      <ul className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
        {data?.items.map((credit) => (
          <li
            key={credit.id}
            className="flex flex-col gap-3 rounded-2xl border border-admin-gray-200 bg-white p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="break-words font-semibold text-admin-gray-900">
                  {credit.customerName}
                </p>
                <p className="font-mono text-xs text-admin-gray-500">
                  {credit.code} · from {credit.sourceReference}
                </p>
              </div>
              <Badge tone={TONE[credit.status]}>{credit.status}</Badge>
            </div>
            <dl className="grid grid-cols-3 gap-2 text-sm">
              <Figure label="Left" value={formatPaise(credit.availablePaise)} />
              <Figure label="Given" value={formatPaise(credit.issuedPaise)} />
              <Figure label="Expires" value={formatIsoDate(credit.expiresOn)} />
            </dl>
            <div className="flex flex-wrap gap-2">
              {onOpenBooking && (
                <button
                  type="button"
                  aria-label={`Open booking ${credit.sourceReference}`}
                  onClick={() => onOpenBooking(credit.sourceBookingId)}
                  className={INSIGHT_BTN}
                >
                  Open booking
                </button>
              )}
              {canCancel && credit.status === 'ACTIVE' && closing !== credit.id && (
                <button
                  type="button"
                  aria-label={`Cancel credit ${credit.code}`}
                  onClick={() => {
                    setClosing(credit.id);
                    setReason('');
                  }}
                  className={INSIGHT_BTN}
                >
                  Cancel credit
                </button>
              )}
            </div>
            {closing === credit.id && (
              <form onSubmit={(e) => void cancel(e, credit)} className="flex flex-col gap-2">
                <label className="flex flex-col gap-1">
                  <span className={INSIGHT_LABEL}>
                    Why? The unused amount can then be refunded on the first booking.
                  </span>
                  <input
                    required
                    minLength={3}
                    maxLength={255}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className={INSIGHT_INPUT}
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  <button type="submit" disabled={busy} className={INSIGHT_BTN}>
                    {busy ? 'Cancelling…' : 'Cancel this credit'}
                  </button>
                  <button type="button" onClick={() => setClosing(null)} className={INSIGHT_BTN}>
                    Keep it
                  </button>
                </div>
              </form>
            )}
          </li>
        ))}
      </ul>
    </InsightSection>
  );
}
