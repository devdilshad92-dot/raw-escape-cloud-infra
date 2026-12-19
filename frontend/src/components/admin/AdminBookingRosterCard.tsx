import { MessageCircle } from 'lucide-react';
import { useState } from 'react';
import { recordAdminBalancePayment, toggleAdminForestPermit } from '../../services/adminCmsApi';
import type { AdminBookingSummary, BalancePaymentMethod } from '../../types/admin';
import { rosterWhatsAppUrl } from '../../utils/rosterLink';
import { statusBadgeClass } from './AdminFormPrimitives';
import { TravelerIdPhotoLinks } from './TravelerIdPhotoLinks';
import { PaymentProofControl } from './PaymentProofControl';
import { formatInr } from '../../utils/tripPackages';
import { isTravelling } from '../../utils/bookingStatus';

const BALANCE_METHODS: Array<{ value: BalancePaymentMethod; label: string }> = [
  { value: 'UPI', label: 'UPI' },
  { value: 'CASH', label: 'Cash' },
  { value: 'BANK_TRANSFER', label: 'Bank' },
];

interface AdminBookingRosterCardProps {
  booking: AdminBookingSummary;
  tripTitle: string | null;
  batchLabel: string | null;
  getToken: () => Promise<string | null>;
  onUpdated: (booking: AdminBookingSummary) => void;
  canTogglePermit: boolean;
  canRecordBalance: boolean;
}

/**
 * Stacked, phone-friendly booking card with 1-tap actions: WhatsApp roster link,
 * forest permit toggle, and balance collection. The server re-checks every action.
 */
export function AdminBookingRosterCard({
  booking,
  tripTitle,
  batchLabel,
  getToken,
  onUpdated,
  canTogglePermit,
  canRecordBalance,
}: AdminBookingRosterCardProps) {
  const [busy, setBusy] = useState<'permit' | 'balance' | null>(null);
  const [pickMethod, setPickMethod] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justPaidPaymentId, setJustPaidPaymentId] = useState<string | null>(null);
  const permit = Boolean(booking.forestPermitTaken);
  const balance = booking.balanceDueInr ?? 0;
  const isActive = isTravelling(booking.status);
  const rosterCount = booking.travelers?.length ?? 0;

  const run = async (kind: 'permit' | 'balance', action: (token: string) => Promise<AdminBookingSummary>) => {
    setBusy(kind);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired. Sign in again.');
      const updated = await action(token);
      onUpdated(updated);
      if (kind === 'balance' && updated.latestOfflinePaymentId) {
        setJustPaidPaymentId(updated.latestOfflinePaymentId);
      }
      setPickMethod(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <article
      className="rounded-2xl border border-admin-gray-200 bg-white p-4 shadow-[0_1px_0_rgba(25,28,27,0.03)]"
      data-testid={`roster-card-${booking.publicReference}`}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-admin-sans text-[17px] font-semibold text-admin-gray-900">{booking.leadName}</p>
          <p className="mt-0.5 font-mono text-[11px] leading-4 text-admin-gray-600">
            <span className="font-mono">{booking.publicReference}</span> · {booking.seatCount} seat(s) ·{' '}
            roster {rosterCount}/{booking.seatCount}
            {booking.leadReferralSource ? ` · via ${booking.leadReferralSource}` : ''}
          </p>
          {(tripTitle || batchLabel) && (
            <p className="mt-1 text-sm text-admin-gray-800">
              {[tripTitle, batchLabel].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
        <span className={statusBadgeClass(booking.status)}>
          {booking.status}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={!canTogglePermit || busy !== null}
          aria-pressed={permit}
          onClick={() =>
            void run('permit', (token) =>
              toggleAdminForestPermit(token, booking.id, { forestPermitTaken: !permit }),
            )
          }
          className={`min-h-[44px] rounded-xl px-3 text-sm font-semibold transition-[background-color,transform] active:scale-[0.98] disabled:opacity-60 ${
            permit ? 'bg-admin-green-50 text-admin-green-600' : 'bg-amber-100 text-amber-800 hover:bg-amber-200/70'
          }`}
        >
          {busy === 'permit' ? 'Saving…' : permit ? 'Permit Taken ✓' : 'Permit: Pending'}
        </button>
        {balance > 0 ? (
          <button
            type="button"
            disabled={!canRecordBalance || !isActive || busy !== null}
            onClick={() => setPickMethod((v) => !v)}
            aria-expanded={pickMethod}
            className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-admin-gray-100 px-3 text-sm font-semibold tabular-nums text-admin-gray-900 hover:bg-admin-gray-200/60 disabled:opacity-60"
          >
            Balance {formatInr(balance)} → Mark Paid
          </button>
        ) : (
          <span className="flex min-h-[44px] items-center justify-center rounded-xl bg-admin-green-50 px-3 text-sm font-semibold text-admin-green-700">
            Paid in full ✓
          </span>
        )}
      </div>

      {pickMethod && balance > 0 && (
        <div className="mt-2 grid grid-cols-3 gap-2" role="group" aria-label="Collected via">
          {BALANCE_METHODS.map((m) => (
            <button
              key={m.value}
              type="button"
              disabled={busy !== null}
              onClick={() =>
                void run('balance', (token) =>
                  recordAdminBalancePayment(token, booking.id, { method: m.value, amountInr: balance }),
                )
              }
              className="min-h-[44px] rounded-xl bg-admin-green-700 text-sm font-semibold text-white disabled:opacity-60"
            >
              {busy === 'balance' ? '…' : `${m.label} ✓`}
            </button>
          ))}
        </div>
      )}

      <a
        href={rosterWhatsAppUrl(booking, tripTitle)}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-2 flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-admin-green-600 text-sm font-semibold text-admin-green-600 hover:bg-admin-green-50"
      >
        <MessageCircle className="h-4 w-4" strokeWidth={1.8} aria-hidden />
        Send Roster Link on WhatsApp
      </a>
      <TravelerIdPhotoLinks booking={booking} getToken={getToken} />
      {justPaidPaymentId && (
        <div className="mt-2 space-y-1 rounded-xl border border-admin-green-200 bg-admin-green-50 p-2.5">
          <p className="text-xs font-semibold text-admin-green-900">Balance recorded. Attach proof (optional):</p>
          <PaymentProofControl
            key={justPaidPaymentId}
            bookingId={booking.id}
            paymentId={justPaidPaymentId}
            hasProof={Boolean(booking.latestOfflinePaymentHasProof)}
            getToken={getToken}
          />
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {error}
        </p>
      )}
    </article>
  );
}
