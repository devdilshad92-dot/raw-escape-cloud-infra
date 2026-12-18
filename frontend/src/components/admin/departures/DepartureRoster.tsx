import { CheckCircle2, MessageCircle, Phone, Search, ShieldCheck, Wallet } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import {
  recordAdminBalancePayment,
  toggleAdminBookingCheckIn,
  toggleAdminForestPermit,
} from '../../../services/adminCmsApi';
import type { BalancePaymentMethod } from '../../../types/admin';
import type { DepartureBookingRow, DepartureDetailResponse } from '../../../types/departures';
import { rosterWhatsAppUrl, whatsAppDigits } from '../../../utils/rosterLink';
import { formatInr } from '../../../utils/tripPackages';

interface DepartureRosterProps {
  departure: DepartureDetailResponse;
  canToggleFieldOps: boolean;
  canRecordBalance: boolean;
  getToken: () => Promise<string | null>;
  onMutated: () => Promise<void>;
  onOpenBooking?: (bookingId: string) => void;
}

const BALANCE_METHODS: Array<{ value: BalancePaymentMethod; label: string }> = [
  { value: 'UPI', label: 'UPI' },
  { value: 'CASH', label: 'Cash' },
  { value: 'BANK_TRANSFER', label: 'Bank transfer' },
];

function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, '')}`;
}

function waHref(phone: string): string {
  return `https://wa.me/${whatsAppDigits(phone)}`;
}

function isBookingAllCheckedIn(booking: DepartureBookingRow): boolean {
  if (booking.travelers.length === 0) return Boolean(booking.checkedInAt);
  return booking.checkedInAt !== null && booking.travelers.every((t) => Boolean(t.checkedInAt));
}

/** Bookings waiting for a refund stay listed but are not expected to travel. */
function isExpected(booking: DepartureBookingRow): boolean {
  return booking.status !== 'REFUND_PENDING';
}

function bookingCheckedInCount(booking: DepartureBookingRow): number {
  if (booking.travelers.length > 0) {
    return booking.travelers.filter((t) => Boolean(t.checkedInAt)).length;
  }
  return booking.checkedInAt ? booking.seatCount : 0;
}

export function DepartureRoster({
  departure,
  canToggleFieldOps,
  canRecordBalance,
  getToken,
  onMutated,
  onOpenBooking,
}: DepartureRosterProps) {
  const [filter, setFilter] = useState('');
  const [busyKeys, setBusyKeys] = useState<Set<string>>(() => new Set());
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});
  const [collectOpenFor, setCollectOpenFor] = useState<string | null>(null);
  const [collectMethod, setCollectMethod] = useState<BalancePaymentMethod>('UPI');
  // Synchronous ref guard so rapid double-clicks never fire two payment requests.
  const payingBookingsRef = useRef<Set<string>>(new Set());

  const setBusy = (key: string, active: boolean) => {
    setBusyKeys((prev) => {
      const next = new Set(prev);
      if (active) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const setCardError = (bookingId: string, msg: string | null) => {
    setCardErrors((prev) => {
      const next = { ...prev };
      if (msg) next[bookingId] = msg;
      else delete next[bookingId];
      return next;
    });
  };

  const runAction = async (
    key: string,
    bookingId: string,
    fn: (token: string) => Promise<unknown>,
  ) => {
    if (busyKeys.has(key)) return;
    setBusy(key, true);
    setCardError(bookingId, null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired. Please sign in again.');
      await fn(token);
      await onMutated();
    } catch (err) {
      setCardError(bookingId, err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(key, false);
    }
  };

  const handleToggleTravelerCheckIn = (
    booking: DepartureBookingRow,
    travelerId: string,
    currentlyCheckedIn: boolean,
  ) =>
    runAction(`checkin:${booking.id}:${travelerId}`, booking.id, (token) =>
      toggleAdminBookingCheckIn(token, booking.id, !currentlyCheckedIn, travelerId),
    );

  const handleToggleBookingCheckIn = (booking: DepartureBookingRow) => {
    const allDone = isBookingAllCheckedIn(booking);
    return runAction(`checkin-all:${booking.id}`, booking.id, (token) =>
      toggleAdminBookingCheckIn(token, booking.id, !allDone),
    );
  };

  const handleTogglePermit = (booking: DepartureBookingRow) =>
    runAction(`permit:${booking.id}`, booking.id, (token) =>
      toggleAdminForestPermit(token, booking.id, {
        forestPermitTaken: !booking.forestPermitTaken,
      }),
    );

  const handleConfirmCollect = async (booking: DepartureBookingRow) => {
    if (payingBookingsRef.current.has(booking.id)) return;
    payingBookingsRef.current.add(booking.id);
    const key = `collect:${booking.id}`;
    setBusy(key, true);
    setCardError(booking.id, null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired. Please sign in again.');
      await recordAdminBalancePayment(token, booking.id, {
        method: collectMethod,
        amountInr: booking.balanceDueInr,
      });
      setCollectOpenFor(null);
      await onMutated();
    } catch (err) {
      setCardError(booking.id, err instanceof Error ? err.message : 'Payment failed.');
    } finally {
      payingBookingsRef.current.delete(booking.id);
      setBusy(key, false);
    }
  };

  const filteredGroups = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    return departure.pickupGroups
      .map((group) => {
        const bookings = q
          ? group.bookings.filter(
              (b) =>
                b.leadName.toLowerCase().includes(q) ||
                b.publicReference.toLowerCase().includes(q) ||
                group.pickupPoint.toLowerCase().includes(q) ||
                (digits.length >= 3 && b.leadPhone.replace(/\D/g, '').includes(digits)) ||
                b.travelers.some((t) => t.fullName.toLowerCase().includes(q)),
            )
          : group.bookings;
        return { ...group, bookings };
      })
      .filter((group) => group.bookings.length > 0);
  }, [departure.pickupGroups, filter]);

  const totalSeats = departure.activeSeats || departure.bookedSeats;
  const driverPhone = departure.operations.driverPhone;
  const stayPhone = departure.operations.stayContactPhone;

  return (
    <div className="flex flex-col gap-4">
      {(driverPhone || stayPhone) && (
        <div
          aria-label="Field contacts"
          className="flex flex-wrap gap-2 md:hidden"
        >
          {driverPhone && (
            <a
              href={telHref(driverPhone)}
              className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl border border-admin-green-200 bg-admin-green-50 px-4 text-sm font-semibold text-admin-green-800"
            >
              <Phone className="h-4 w-4" aria-hidden="true" />
              <span>Call driver</span>
            </a>
          )}
          {stayPhone && (
            <a
              href={telHref(stayPhone)}
              className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-800"
            >
              <Phone className="h-4 w-4" aria-hidden="true" />
              <span>Call stay</span>
            </a>
          )}
        </div>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="font-mono text-sm font-semibold text-admin-gray-900 tabular-nums">
          {departure.checkedInCount} of {totalSeats} checked in
        </p>
        <label className="relative flex w-full items-center sm:max-w-xs">
          <Search
            className="pointer-events-none absolute left-3 h-4 w-4 text-admin-gray-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter name, reference, phone…"
            aria-label="Filter roster"
            className="studio-raw min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white pl-9 pr-3 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-600/30"
          />
        </label>
      </div>

      {filteredGroups.length === 0 ? (
        <div className="studio-card py-10 text-center text-sm text-admin-gray-600">
          {filter.trim()
            ? 'No bookings match this filter.'
            : 'No confirmed bookings on this departure yet.'}
        </div>
      ) : (
        filteredGroups.map((group) => {
          const expected = group.bookings.filter(isExpected);
          const groupSeats = expected.reduce((sum, b) => sum + b.seatCount, 0);
          const groupCheckedIn = expected.reduce(
            (sum, b) => sum + bookingCheckedInCount(b),
            0,
          );
          return (
            <section
              key={group.pickupPoint}
              aria-label={`Pickup: ${group.pickupPoint}`}
              className="flex flex-col gap-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-admin-gray-200 pb-2">
                <h3 className="font-admin-sans text-base font-semibold text-admin-gray-900">
                  {group.pickupPoint}
                </h3>
                <span className="font-mono text-xs text-admin-gray-600 tabular-nums">
                  {groupCheckedIn} of {groupSeats} checked in
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {group.bookings.map((booking) => {
                  const canCheckIn = canToggleFieldOps && isExpected(booking);
                  const allDone = isBookingAllCheckedIn(booking);
                  const missingNames = Math.max(0, booking.seatCount - booking.travelers.length);
                  const bookingBusy =
                    busyKeys.has(`checkin-all:${booking.id}`) ||
                    busyKeys.has(`permit:${booking.id}`) ||
                    busyKeys.has(`collect:${booking.id}`);
                  const cardError = cardErrors[booking.id];
                  const isCollecting = collectOpenFor === booking.id;

                  return (
                    <article
                      key={booking.id}
                      className="flex flex-col gap-3 rounded-2xl border border-admin-gray-200 bg-white p-4 shadow-sm"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className="break-words font-semibold text-admin-gray-900">
                            {booking.leadName}
                          </h4>
                          <p className="font-mono text-xs text-admin-gray-500">
                            {onOpenBooking ? (
                              <button
                                type="button"
                                onClick={() => onOpenBooking(booking.id)}
                                className="relative after:absolute after:-inset-3.5 after:content-[''] font-semibold text-admin-green-800 underline decoration-admin-green-300 underline-offset-2"
                              >
                                {booking.publicReference}
                              </button>
                            ) : (
                              booking.publicReference
                            )}{' '}
                            · {booking.seatCount} {booking.seatCount === 1 ? 'seat' : 'seats'}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <a
                            href={telHref(booking.leadPhone)}
                            aria-label={`Call ${booking.leadName}`}
                            className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl border border-admin-gray-200 bg-white text-admin-green-700 hover:bg-admin-green-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
                          >
                            <Phone className="h-4 w-4" aria-hidden="true" />
                          </a>
                          <a
                            href={waHref(booking.leadPhone)}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`WhatsApp ${booking.leadName}`}
                            className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl border border-admin-gray-200 bg-white text-admin-green-700 hover:bg-admin-green-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
                          >
                            <MessageCircle className="h-4 w-4" aria-hidden="true" />
                          </a>
                        </div>
                      </div>

                      {booking.gearSummary && booking.gearSummary !== '—' && (
                        <p className="text-xs text-admin-gray-600">
                          <span className="font-semibold text-admin-gray-700">Gear:</span>{' '}
                          {booking.gearSummary}
                        </p>
                      )}

                      {!isExpected(booking) && (
                        <p className="rounded-lg bg-[#FFEDD5] px-3 py-1.5 text-xs font-medium text-[#9A5800]">
                          Refund pending. Not counted as travelling.
                        </p>
                      )}

                      {missingNames > 0 && isExpected(booking) && (
                        <p className="rounded-lg bg-[#FFEDD5] px-3 py-1.5 text-xs font-medium text-[#9A5800]">
                          {missingNames} {missingNames === 1 ? 'name' : 'names'} missing
                        </p>
                      )}

                      {booking.travelers.length > 0 && (
                        <ul className="flex flex-col gap-2 border-t border-admin-gray-100 pt-3">
                          {booking.travelers.map((t) => {
                            const checked = Boolean(t.checkedInAt);
                            const tKey = `checkin:${booking.id}:${t.id}`;
                            const tBusy = busyKeys.has(tKey) || busyKeys.has(`checkin-all:${booking.id}`);
                            return (
                              <li
                                key={t.id}
                                className="flex items-center justify-between gap-3 rounded-xl border border-admin-gray-100 bg-admin-gray-50 p-2.5"
                              >
                                <div className="min-w-0">
                                  <p className="break-words text-sm font-medium text-admin-gray-900">
                                    {t.fullName}
                                    {t.age != null && (
                                      <span className="ml-1.5 font-mono text-xs text-admin-gray-500">
                                        {t.age}y
                                      </span>
                                    )}
                                  </p>
                                  {t.emergencyContactPhone && (
                                    <a
                                      href={telHref(t.emergencyContactPhone)}
                                      className="mt-0.5 inline-flex min-h-[32px] items-center gap-1 text-xs text-admin-green-700 underline underline-offset-2"
                                    >
                                      <Phone className="h-3 w-3" aria-hidden="true" />
                                      <span>
                                        ICE{t.emergencyContactName ? `: ${t.emergencyContactName}` : ''}{' '}
                                        ({t.emergencyContactPhone})
                                      </span>
                                    </a>
                                  )}
                                </div>
                                {canCheckIn && (
                                  <button
                                    type="button"
                                    disabled={tBusy}
                                    aria-pressed={checked}
                                    onClick={() => void handleToggleTravelerCheckIn(booking, t.id, checked)}
                                    className={`inline-flex min-h-[48px] md:min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3 text-sm font-semibold transition-colors disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600 ${
                                      checked
                                        ? 'border-admin-green-600 bg-admin-green-700 text-white'
                                        : 'border-admin-gray-300 bg-white text-admin-gray-800 hover:border-admin-green-700'
                                    }`}
                                  >
                                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                                    <span>{checked ? 'Checked in' : 'Check in'}</span>
                                  </button>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}

                      <div className="flex flex-wrap items-center gap-2 border-t border-admin-gray-100 pt-3">
                        {canCheckIn && (
                          <button
                            type="button"
                            disabled={bookingBusy}
                            onClick={() => void handleToggleBookingCheckIn(booking)}
                            className={`inline-flex min-h-[48px] md:min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3.5 text-sm font-semibold disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600 ${
                              allDone
                                ? 'border-admin-green-600 bg-admin-green-50 text-admin-green-800'
                                : 'border-admin-green-700 bg-admin-green-700 text-white hover:bg-admin-green-800'
                            }`}
                          >
                            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                            <span>{allDone ? 'Undo check-in' : 'Check in all'}</span>
                          </button>
                        )}

                        {departure.requiresPermit && canCheckIn && (
                          <button
                            type="button"
                            disabled={bookingBusy}
                            aria-pressed={booking.forestPermitTaken}
                            onClick={() => void handleTogglePermit(booking)}
                            className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 text-sm font-semibold disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600 ${
                              booking.forestPermitTaken
                                ? 'border-admin-green-600 bg-admin-green-50 text-admin-green-800'
                                : 'border-admin-gray-300 bg-white text-admin-gray-800 hover:border-admin-green-700'
                            }`}
                          >
                            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                            <span>{booking.forestPermitTaken ? 'Permit done' : 'Permit pending'}</span>
                          </button>
                        )}

                        {booking.detailsMissing > 0 && (
                          <a
                            href={rosterWhatsAppUrl(booking, departure.tripTitle)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-gray-800 hover:border-admin-green-700 hover:text-admin-green-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
                          >
                            <MessageCircle className="h-4 w-4" aria-hidden="true" />
                            <span>Send roster link</span>
                          </a>
                        )}
                      </div>

                      {booking.balanceDueInr > 0 && isExpected(booking) && (
                        <div className="flex flex-col gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono text-sm font-semibold text-amber-900 tabular-nums">
                              Balance due: {formatInr(booking.balanceDueInr)}
                            </span>
                            {canRecordBalance && !isCollecting && (
                              <button
                                type="button"
                                disabled={bookingBusy}
                                onClick={() => {
                                  setCollectOpenFor(booking.id);
                                  setCollectMethod('UPI');
                                }}
                                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-admin-green-700 px-3.5 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
                              >
                                <Wallet className="h-4 w-4" aria-hidden="true" />
                                <span>Collect {formatInr(booking.balanceDueInr)}</span>
                              </button>
                            )}
                          </div>

                          {canRecordBalance && isCollecting && (
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <select
                                aria-label="Payment method"
                                value={collectMethod}
                                onChange={(e) => setCollectMethod(e.target.value as BalancePaymentMethod)}
                                className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                              >
                                {BALANCE_METHODS.map((m) => (
                                  <option key={m.value} value={m.value}>
                                    {m.label}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={busyKeys.has(`collect:${booking.id}`)}
                                onClick={() => void handleConfirmCollect(booking)}
                                className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
                              >
                                {busyKeys.has(`collect:${booking.id}`) ? 'Recording…' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                disabled={busyKeys.has(`collect:${booking.id}`)}
                                onClick={() => setCollectOpenFor(null)}
                                className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-gray-700"
                              >
                                Cancel
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {cardError && (
                        <p
                          role="alert"
                          className="rounded-lg border border-[#FFDAD6] bg-[#FFDAD6]/40 px-3 py-2 text-xs text-[#93000A]"
                        >
                          {cardError}
                        </p>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}
