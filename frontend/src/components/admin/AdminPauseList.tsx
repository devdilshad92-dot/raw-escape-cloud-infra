import { useState } from 'react';
import { updatePauses } from '../../services/adminCmsApi';
import type { OnlineBookingStatus, PauseFlags } from '../../types/admin';

interface AdminPauseListProps {
  status: OnlineBookingStatus;
  getToken: () => Promise<string | null>;
  canManage: boolean;
  isSuperAdmin: boolean;
  onChange: (status: OnlineBookingStatus) => void;
}

const ITEMS: { key: keyof PauseFlags; label: string; help: string; superAdminOnly?: boolean }[] = [
  {
    key: 'onlinePaymentsPaused',
    label: 'Online payments',
    help: 'While paused, stops new website bookings, balance payments and gear payments. Offline payments keep working, and a payment already under way is still recorded.',
  },
  {
    key: 'promoCodesPaused',
    label: 'Promo codes',
    help: 'While paused, no code gives a discount. Bookings already made keep their price.',
  },
  {
    key: 'squadReferralsPaused',
    label: 'Squad referral codes',
    help: "While paused, friends' codes give no discount and the sharing card is hidden.",
  },
  {
    key: 'groupDiscountsPaused',
    label: 'Group discounts',
    help: "While paused, no trek gives its group discount, on the website or at the desk. Each trek's own setting is kept, and bookings already made keep their price.",
  },
  {
    key: 'loyaltyPaused',
    label: 'Loyalty points',
    help: 'While paused, points cannot be used. Customers keep them, still earn them, and expiry dates do not change.',
    superAdminOnly: true,
  },
  {
    key: 'travelCreditPaused',
    label: 'Travel credit',
    help: 'While paused, credit cannot be given or used. Customers keep it, and expiry dates do not change.',
    superAdminOnly: true,
  },
];

/** Pause or resume payments and offers without touching each feature's own settings. */
export function AdminPauseList({
  status,
  getToken,
  canManage,
  isSuperAdmin,
  onChange,
}: AdminPauseListProps) {
  const [savingKey, setSavingKey] = useState<keyof PauseFlags | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggle(key: keyof PauseFlags, paused: boolean) {
    setSavingKey(key);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      onChange(await updatePauses(token, { [key]: paused }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to change the pause.');
    } finally {
      setSavingKey(null);
    }
  }

  return (
    <div className="mt-5 border-t border-admin-gray-200 pt-4">
      <h3 className="font-admin-sans text-base font-bold text-admin-gray-900">
        Payments and offers
      </h3>
      {error && (
        <p
          role="alert"
          className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 font-body text-sm text-amber-900"
        >
          {error}
        </p>
      )}
      <ul className="mt-1 divide-y divide-admin-gray-200">
        {ITEMS.map(({ key, label, help, superAdminOnly }) => {
          const paused = status[key] === true;
          const mayChange = canManage && (!superAdminOnly || isSuperAdmin);
          return (
            <li
              key={key}
              className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
            >
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 font-body text-sm font-semibold text-admin-gray-900">
                  {label}
                  <span
                    className={
                      paused
                        ? 'rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800'
                        : 'rounded-full bg-admin-gray-100 px-2.5 py-0.5 text-xs font-semibold text-admin-gray-600'
                    }
                  >
                    {paused ? 'Paused' : 'Not paused'}
                  </span>
                </p>
                <p className="mt-0.5 font-body text-sm text-admin-gray-600">
                  {help}
                  {superAdminOnly && canManage && !isSuperAdmin
                    ? ' Only a super admin can change this.'
                    : ''}
                </p>
              </div>
              {mayChange && (
                <button
                  type="button"
                  disabled={savingKey !== null}
                  aria-label={`${paused ? 'Resume' : 'Pause'} ${label.toLowerCase()}`}
                  onClick={() => void toggle(key, !paused)}
                  className={
                    paused
                      ? 'min-h-[44px] w-full shrink-0 rounded-lg bg-admin-green-700 px-4 font-label text-label-md font-semibold text-white transition-colors hover:bg-admin-green-800 disabled:opacity-50 sm:w-28'
                      : 'min-h-[44px] w-full shrink-0 rounded-lg border border-admin-gray-300 bg-white px-4 font-label text-label-md font-semibold text-admin-gray-800 transition-colors hover:border-admin-green-700 hover:text-admin-green-800 disabled:opacity-50 sm:w-28'
                  }
                >
                  {savingKey === key ? 'Saving…' : paused ? 'Resume' : 'Pause'}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
