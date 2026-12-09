import { useMemo, useState, type FormEvent } from 'react';
import { createAdminOfflineBooking } from '../../services/adminCmsApi';
import type {
  AdminBatch,
  AdminBookingSummary,
  AdminTrip,
  BookingSource,
  OfflinePaymentMethod,
} from '../../types/admin';
import {
  addonsTotal,
  estimateGearAddons,
  gearKey,
  gearSelections,
  gearUnitPrice,
  type GearQuantities,
} from '../../utils/gear';
import { formatInr } from '../../utils/tripPackages';

interface AdminOfflineBookingModalProps {
  isOpen: boolean;
  batches: AdminBatch[];
  trips: AdminTrip[];
  getToken: () => Promise<string | null>;
  onClose: () => void;
  onCreated: (created: AdminBookingSummary) => void;
}

const CHANNELS: Array<{ value: Exclude<BookingSource, 'WEBSITE'>; label: string }> = [
  { value: 'WHATSAPP', label: 'WhatsApp' },
  { value: 'PHONE', label: 'Phone Call' },
  { value: 'WALK_IN', label: 'Walk-in' },
  { value: 'INSTAGRAM', label: 'Instagram DM' },
];

const PAYMENT_METHODS: Array<{ value: OfflinePaymentMethod; label: string }> = [
  { value: 'UPI_DIRECT', label: 'UPI Direct' },
  { value: 'BANK_TRANSFER', label: 'Bank Transfer' },
  { value: 'CASH', label: 'Cash' },
];

/**
 * Concurrency-safe manual booking modal for WhatsApp, Phone, Walk-in, and Instagram reservations.
 */
export function AdminOfflineBookingModal({
  isOpen,
  batches,
  trips,
  getToken,
  onClose,
  onCreated,
}: AdminOfflineBookingModalProps) {
  const openBatches = useMemo(
    () => batches.filter((b) => b.status !== 'CANCELLED' && b.status !== 'CLOSED'),
    [batches],
  );
  const tripsById = useMemo(() => new Map(trips.map((t) => [t.id, t])), [trips]);

  const [batchId, setBatchId] = useState<string>(() => openBatches[0]?.id ?? '');
  const [bookingSource, setBookingSource] = useState<Exclude<BookingSource, 'WEBSITE'>>('WHATSAPP');
  const [seatCount, setSeatCount] = useState<number>(1);
  const [packageId, setPackageId] = useState<string>('');
  const [gearQuantities, setGearQuantities] = useState<GearQuantities>({});
  const [leadName, setLeadName] = useState('');
  const [leadEmail, setLeadEmail] = useState('');
  const [leadPhone, setLeadPhone] = useState('');
  const [pickupPoint, setPickupPoint] = useState('');
  const [manualDiscountInr, setManualDiscountInr] = useState('0');
  const [manualDiscountReason, setManualDiscountReason] = useState('');
  const [amountPaidInr, setAmountPaidInr] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState<OfflinePaymentMethod>('UPI_DIRECT');
  const [offlinePaymentNote, setOfflinePaymentNote] = useState('');
  const [allowOverbook, setAllowOverbook] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const selectedBatch = openBatches.find((b) => b.id === batchId) ?? openBatches[0] ?? null;
  const selectedTrip = selectedBatch ? tripsById.get(selectedBatch.tripId) ?? null : null;
  const packages = selectedTrip?.packages ?? [];
  const activePackage = packages.find((p) => p.id === packageId) ?? packages[0] ?? null;

  const unitPrice = activePackage?.priceInr ?? selectedBatch?.priceInr ?? 0;
  const subtotal = unitPrice * seatCount;
  const groupDiscount =
    selectedTrip?.groupDiscountMinSeats &&
    selectedTrip?.groupDiscountPercent &&
    seatCount >= selectedTrip.groupDiscountMinSeats
      ? Math.floor((subtotal * selectedTrip.groupDiscountPercent) / 100)
      : 0;
  const gearList = gearSelections(selectedTrip?.gearItems, gearQuantities);
  const addons = addonsTotal(estimateGearAddons(selectedTrip?.gearItems, gearList));
  const discountVal = Math.max(0, Number.parseInt(manualDiscountInr || '0', 10) || 0);
  const estimatedTotal = Math.max(0, subtotal - groupDiscount - discountVal + addons);
  const paidVal = Math.max(0, Number.parseInt(amountPaidInr || '0', 10) || 0);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!selectedBatch) {
      setError('Select an open batch.');
      return;
    }
    if (leadName.trim().length < 2) {
      setError('Lead name must be at least 2 characters.');
      return;
    }
    if (!leadEmail.includes('@')) {
      setError('Enter a valid lead email.');
      return;
    }
    if (leadPhone.trim().length < 7) {
      setError('Enter a valid phone number.');
      return;
    }

    setIsSaving(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const created = await createAdminOfflineBooking(token, {
        batchId: selectedBatch.id,
        bookingSource,
        seatCount,
        leadName: leadName.trim(),
        leadEmail: leadEmail.trim().toLowerCase(),
        leadPhone: leadPhone.trim(),
        pickupPoint: pickupPoint.trim() || null,
        packageId: activePackage?.id ?? null,
        gear: gearList,
        manualDiscountInr: discountVal,
        manualDiscountReason: manualDiscountReason.trim() || null,
        amountPaidInr: paidVal,
        paymentMethod,
        offlinePaymentNote: offlinePaymentNote.trim() || null,
        allowOverbook,
      });
      onCreated(created);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create offline booking.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="offline-booking-heading"
      data-testid="offline-booking-modal"
      className="fixed inset-0 z-50 bg-scrim/60 flex items-end sm:items-center justify-center p-0 sm:p-gutter-md"
    >
      <div className="w-full max-w-2xl max-h-[92dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-surface border border-outline-variant shadow-xl p-3.5 sm:p-gutter-lg flex flex-col gap-gutter-md">
        <div className="flex items-start justify-between gap-gutter-md border-b border-outline-variant pb-gutter-sm">
          <div>
            <h3 id="offline-booking-heading" className="font-headline text-headline-sm text-on-surface">
              New Offline / WhatsApp Booking
            </h3>
            <p className="font-body text-body-sm text-on-surface-variant">
              Allocates batch seats atomically with row-level locking and generates a pass token.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close offline booking modal"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] rounded-md border border-outline-variant text-on-surface-variant"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-gutter-md">
          {error && (
            <p role="alert" className="p-2 rounded bg-error-container text-on-error-container text-body-sm">
              {error}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Booking Channel</span>
              <select
                value={bookingSource}
                onChange={(e) => setBookingSource(e.target.value as Exclude<BookingSource, 'WEBSITE'>)}
                className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
              >
                {CHANNELS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Batch</span>
              <select
                value={selectedBatch?.id ?? ''}
                onChange={(e) => {
                  setBatchId(e.target.value);
                  setPackageId('');
                  setGearQuantities({});
                }}
                className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
              >
                {openBatches.map((b) => {
                  const t = tripsById.get(b.tripId);
                  return (
                    <option key={b.id} value={b.id}>
                      {t?.title ?? 'Trip'} — {b.batchCode} ({b.seatsLeft} left)
                    </option>
                  );
                })}
              </select>
            </label>

            {packages.length > 0 && (
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-on-surface-variant">Package Tier</span>
                <select
                  value={activePackage?.id ?? ''}
                  onChange={(e) => setPackageId(e.target.value)}
                  className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
                >
                  {packages.map((pkg) => (
                    <option key={pkg.id} value={pkg.id}>
                      {pkg.name} ({formatInr(pkg.priceInr)})
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Seats</span>
              <input
                type="number"
                min={1}
                max={20}
                value={seatCount}
                onChange={(e) => setSeatCount(Math.max(1, Number.parseInt(e.target.value || '1', 10)))}
                className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-sm">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Lead Name</span>
              <input
                type="text"
                required
                value={leadName}
                onChange={(e) => setLeadName(e.target.value)}
                className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Lead Email</span>
              <input
                type="email"
                required
                value={leadEmail}
                onChange={(e) => setLeadEmail(e.target.value)}
                className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Lead Phone</span>
              <input
                type="tel"
                required
                value={leadPhone}
                onChange={(e) => setLeadPhone(e.target.value)}
                className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
              />
            </label>
          </div>

          {selectedTrip?.gearItems && selectedTrip.gearItems.length > 0 && (
            <div className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Gear Add-ons</span>
              <div className="flex flex-col gap-1">
                {selectedTrip.gearItems.map((item) => (
                  <div
                    key={item.id}
                    className="p-2 rounded border border-outline-variant bg-surface-container-low flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <span>{item.name}</span>
                    <div className="flex gap-3">
                      {(['RENT', 'BUY'] as const).map((mode) => {
                        const price = gearUnitPrice(item, mode);
                        if (price === null) return null;
                        return (
                          <label key={mode} className="inline-flex items-center gap-1">
                            <span>
                              {mode} ({formatInr(price)})
                            </span>
                            <input
                              type="number"
                              min={0}
                              max={20}
                              value={gearQuantities[gearKey(item.id, mode)] ?? 0}
                              onChange={(e) =>
                                setGearQuantities((prev) => ({
                                  ...prev,
                                  [gearKey(item.id, mode)]: Math.max(
                                    0,
                                    Number.parseInt(e.target.value || '0', 10) || 0,
                                  ),
                                }))
                              }
                              className="w-12 px-1 py-0.5 rounded border border-outline text-right font-mono"
                            />
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-sm">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                Manual Discount (₹)
              </span>
              <input
                type="number"
                min={0}
                value={manualDiscountInr}
                onChange={(e) => setManualDiscountInr(e.target.value)}
                className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                Discount Reason
              </span>
              <input
                type="text"
                value={manualDiscountReason}
                onChange={(e) => setManualDiscountReason(e.target.value)}
                placeholder="Group / returning trekker"
                className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Pickup Point</span>
              <input
                type="text"
                value={pickupPoint}
                onChange={(e) => setPickupPoint(e.target.value)}
                placeholder="Optional boarding point"
                className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-sm">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                Amount Paid Now (₹)
              </span>
              <input
                type="number"
                min={0}
                value={amountPaidInr}
                onChange={(e) => setAmountPaidInr(e.target.value)}
                className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Payment Method</span>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as OfflinePaymentMethod)}
                className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Payment Note</span>
              <input
                type="text"
                value={offlinePaymentNote}
                onChange={(e) => setOfflinePaymentNote(e.target.value)}
                placeholder="UPI ref / receipt #"
                className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
              />
            </label>
          </div>

          <div className="p-3 rounded-lg bg-primary-container/25 border border-primary/25 flex flex-wrap items-center justify-between gap-2 text-sm font-mono">
            <span>Total: {formatInr(estimatedTotal)}</span>
            <span>Balance Due: {formatInr(Math.max(0, estimatedTotal - paidVal))}</span>
          </div>

          <label className="inline-flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={allowOverbook}
              onChange={(e) => setAllowOverbook(e.target.checked)}
            />
            <span>Allow overbook if batch seats are full</span>
          </label>

          <div className="flex justify-end gap-gutter-sm">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-gutter-md rounded-md border border-outline font-label text-label-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="min-h-[44px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg disabled:opacity-50"
            >
              {isSaving ? 'Booking...' : 'Create Offline Booking'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
