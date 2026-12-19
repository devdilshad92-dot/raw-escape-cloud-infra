import {
  CheckCircle2,
  FileSignature,
  MessageCircle,
  Phone,
  QrCode,
  Search,
  ShieldCheck,
  Wallet,
  WifiOff,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  recordAdminBalancePayment,
  toggleAdminForestPermit,
} from '../../../services/adminCmsApi';
import { checkInSync, sendCheckIn, withPendingCheckIns } from '../../../services/checkInSync';
import type { BalancePaymentMethod } from '../../../types/admin';
import type { DepartureBookingRow, DepartureDetailResponse } from '../../../types/departures';
import { isClientError } from '../../../utils/checkInQueue';
import { rosterWhatsAppUrl, whatsAppDigits } from '../../../utils/rosterLink';
import { formatInr } from '../../../utils/tripPackages';
import { formatIsoDate } from '../../../utils/batchLifecycle';
import { MessageTemplatePicker } from '../messaging/MessageTemplatePicker';
import { StaffWaiverPanel } from '../bookings/StaffWaiverPanel';
import { ScanCheckIn } from './ScanCheckIn';

interface DepartureRosterProps {
  departure: DepartureDetailResponse;
  canToggleFieldOps: boolean;
  canRecordBalance: boolean;
  canMessage?: boolean;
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

function signedCount(booking: DepartureBookingRow): number {
  return booking.travelers.filter((t) => t.waiverSigned).length;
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
  canMessage = false,
  getToken,
  onMutated,
  onOpenBooking,
}: DepartureRosterProps) {
  const [filter, setFilter] = useState('');
  const [busyKeys, setBusyKeys] = useState<Set<string>>(() => new Set());
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});
  const [waiversFor, setWaiversFor] = useState<string | null>(null);
  const [collectOpenFor, setCollectOpenFor] = useState<string | null>(null);
  const [collectMethod, setCollectMethod] = useState<BalancePaymentMethod>('UPI');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [highlightedBookingId, setHighlightedBookingId] = useState<string | null>(null);
  // Synchronous ref guard so rapid double-clicks never fire two payment requests.
  const payingBookingsRef = useRef<Set<string>>(new Set());
  const sync = useSyncExternalStore(checkInSync.subscribe, checkInSync.getState);
  const pendingCount = sync.pending.length;
  const onMutatedRef = useRef(onMutated);
  const previousPendingRef = useRef(pendingCount);

  useEffect(() => {
    onMutatedRef.current = onMutated;
    checkInSync.setTokenSource(getToken);
  });

  useEffect(() => {
    void checkInSync.flush();
  }, []);

  // Reload once everything queued has reached the server.
  useEffect(() => {
    if (previousPendingRef.current > 0 && pendingCount === 0) void onMutatedRef.current();
    previousPendingRef.current = pendingCount;
  }, [pendingCount]);

  const pickupGroups = useMemo(
    () =>
      departure.pickupGroups.map((group) => ({
        ...group,
        bookings: group.bookings.map((b) => withPendingCheckIns(b, sync.pending)),
      })),
    [departure.pickupGroups, sync.pending],
  );
  const checkedInCount = useMemo(() => {
    const count = (groups: typeof pickupGroups) =>
      groups
        .flatMap((group) => group.bookings)
        .filter(isExpected)
        .reduce((sum, b) => sum + bookingCheckedInCount(b), 0);
    return departure.checkedInCount + count(pickupGroups) - count(departure.pickupGroups);
  }, [departure, pickupGroups]);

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

  const runCheckInWithQueue = async (
    key: string,
    bookingId: string,
    checkedIn: boolean,
    travelerId?: string,
  ) => {
    if (busyKeys.has(key)) return;
    const item = { bookingId, travelerId, checkedIn, occurredAt: new Date().toISOString() };
    setCardError(bookingId, null);
    checkInSync.clearRejected(bookingId);
    if (checkInSync.getState().pending.length > 0) {
      // Keep the order: an older queued value must never land after this one.
      checkInSync.enqueue(item);
      void checkInSync.flush();
      return;
    }
    setBusy(key, true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired. Please sign in again.');
      // The server stamps the time itself unless the check-in arrives late.
      await sendCheckIn(token, { bookingId, travelerId, checkedIn });
      await onMutated();
    } catch (err) {
      if (isClientError(err)) {
        setCardError(bookingId, err instanceof Error ? err.message : 'Check-in failed.');
      } else {
        checkInSync.enqueue(item);
      }
    } finally {
      setBusy(key, false);
    }
  };

  const handleToggleTravelerCheckIn = (
    booking: DepartureBookingRow,
    travelerId: string,
    currentlyCheckedIn: boolean,
  ) => runCheckInWithQueue(`checkin:${booking.id}:${travelerId}`, booking.id, !currentlyCheckedIn, travelerId);

  const handleToggleBookingCheckIn = (booking: DepartureBookingRow) => {
    const allDone = isBookingAllCheckedIn(booking);
    return runCheckInWithQueue(`checkin-all:${booking.id}`, booking.id, !allDone);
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
    return pickupGroups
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
  }, [pickupGroups, filter]);

  const waiversInUse = departure.checks?.some((c) => c.key === 'waivers_signed') ?? false;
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

      {pendingCount > 0 && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900"
        >
          <span className="inline-flex items-center gap-2">
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {pendingCount}{' '}
              {pendingCount === 1 ? 'check-in waiting to sync' : 'check-ins waiting to sync'}
            </span>
          </span>
          <button
            type="button"
            onClick={() => void checkInSync.flush()}
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-amber-400 bg-white px-3 text-xs font-semibold text-amber-900"
          >
            Retry now
          </button>
        </div>
      )}

      {Object.keys(sync.rejected).length > 0 && (
        <p
          role="alert"
          className="rounded-xl border border-error-container bg-error-container/40 px-4 py-2.5 text-sm text-danger-ink"
        >
          Some check-ins were not saved: {[...new Set(Object.values(sync.rejected))].join(' ')}
        </p>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <p className="font-mono text-sm font-semibold text-admin-gray-900 tabular-nums">
            {checkedInCount} of {totalSeats} checked in
          </p>
          {canToggleFieldOps && (
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-admin-green-700 bg-admin-green-50 px-3.5 text-sm font-semibold text-admin-green-800 hover:bg-admin-green-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
            >
              <QrCode className="h-4 w-4" aria-hidden="true" />
              <span>Scan check-in</span>
            </button>
          )}
        </div>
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
                  const cardError = cardErrors[booking.id] ?? sync.rejected[booking.id];
                  const waiting = sync.pending.some((item) => item.bookingId === booking.id);
                  const isCollecting = collectOpenFor === booking.id;

                  return (
                    <article
                      key={booking.id}
                      id={`roster-booking-${booking.id}`}
                      data-highlighted={highlightedBookingId === booking.id ? 'true' : undefined}
                      className={`flex flex-col gap-3 rounded-2xl border bg-white p-4 shadow-sm ${
                        highlightedBookingId === booking.id
                          ? 'border-admin-green-700 ring-2 ring-admin-green-600/40'
                          : 'border-admin-gray-200'
                      }`}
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
                        <p className="rounded-lg bg-warning-container px-3 py-1.5 text-xs font-medium text-warning">
                          Refund pending. Not counted as travelling.
                        </p>
                      )}

                      {missingNames > 0 && isExpected(booking) && (
                        <p className="rounded-lg bg-warning-container px-3 py-1.5 text-xs font-medium text-warning">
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
                                        {t.emergencyContactRelationship
                                          ? ` · ${t.emergencyContactRelationship} `
                                          : ''}
                                        ({t.emergencyContactPhone})
                                      </span>
                                    </a>
                                  )}
                                  {!t.emergencyContactPhone && isExpected(booking) && (
                                    <p className="text-xs font-medium text-warning">
                                      No emergency contact
                                    </p>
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

                        {waiversInUse && canToggleFieldOps && isExpected(booking) && (
                          <button
                            type="button"
                            aria-expanded={waiversFor === booking.id}
                            onClick={() =>
                              setWaiversFor(waiversFor === booking.id ? null : booking.id)
                            }
                            className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600 ${
                              signedCount(booking) >= booking.seatCount
                                ? 'border-admin-green-600 bg-admin-green-50 text-admin-green-800'
                                : 'border-admin-gray-300 bg-white text-admin-gray-800 hover:border-admin-green-700'
                            }`}
                          >
                            <FileSignature className="h-4 w-4" aria-hidden="true" />
                            <span>
                              Waivers {signedCount(booking)}/{booking.seatCount}
                            </span>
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
                        {canMessage && (
                          <MessageTemplatePicker
                            phone={booking.leadPhone}
                            recipientLabel={booking.leadName}
                            bookingId={booking.id}
                            kind="DEPARTURE"
                            buttonLabel="Template"
                            getToken={getToken}
                            vars={{
                              name: booking.leadName,
                              trip: departure.tripTitle,
                              date: formatIsoDate(departure.startDate),
                              reference: booking.publicReference,
                              balance: formatInr(booking.balanceDueInr ?? 0),
                            }}
                          />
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

                      {waiversFor === booking.id && (
                        <StaffWaiverPanel
                          bookingId={booking.id}
                          trekStart={departure.startDate}
                          getToken={getToken}
                          onSigned={onMutated}
                        />
                      )}

                      {waiting && (
                        <p className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-900">
                          <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Saved on this phone, waiting to sync</span>
                        </p>
                      )}

                      {cardError && (
                        <p
                          role="alert"
                          className="rounded-lg border border-error-container bg-error-container/40 px-3 py-2 text-xs text-danger-ink"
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

      <ScanCheckIn
        isOpen={scannerOpen}
        batchId={departure.batchId}
        getToken={getToken}
        onClose={() => setScannerOpen(false)}
        onFoundBooking={(booking) => {
          setScannerOpen(false);
          setFilter('');
          setHighlightedBookingId(booking.id);
          const listed = departure.pickupGroups.some((g) =>
            g.bookings.some((b) => b.id === booking.id),
          );
          // Booked after this screen loaded: fetch the roster so the card exists.
          if (!listed) void onMutated();
          window.requestAnimationFrame(() => {
            const el = document.getElementById(`roster-booking-${booking.id}`);
            el?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
          });
        }}
      />
    </div>
  );
}
