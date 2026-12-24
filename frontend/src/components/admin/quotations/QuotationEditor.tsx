import { AlertCircle, Plus, X } from 'lucide-react';
import { useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../../hooks/useFocusTrap';
import { createQuotation, updateQuotation } from '../../../services/customersApi';
import type { AdminBatch, AdminLead, AdminTrip } from '../../../types/admin';
import { BROCHURE_TEMPLATES } from '../../../types/brochure';
import type { QuotationDesign, QuotationResponse } from '../../../types/customers';
import { todayIst } from '../../../utils/batchLifecycle';
import { MAX_STAFF_SEATS, seatsFromGroupSize } from '../../../utils/deskPrefill';
import {
  copyLines,
  digitsOnly,
  draftKey,
  formatInr,
  offerError,
  parseNonNegInt,
  parsePosInt,
  subtotalOf,
  toInstalmentDrafts,
  toInstalments,
  toItems,
  toLineDrafts,
  toOptionDrafts,
  toOptionInputs,
  type InstalmentDraft,
  type LineDraft,
  type OptionDraft,
} from './quotationDraft';
import {
  LineItemsField,
  PackageOptionsField,
  PaymentScheduleField,
} from './QuotationOfferFields';

interface QuotationEditorProps {
  trips: AdminTrip[];
  batches: AdminBatch[];
  getToken: () => Promise<string | null>;
  initialLead?: AdminLead | null;
  initialQuotation?: QuotationResponse | null;
  onClose: () => void;
  onSaved: (quotation: QuotationResponse) => void;
}

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function initialTripAndBatch(
  trips: AdminTrip[],
  batches: AdminBatch[],
  lead?: AdminLead | null,
  existing?: QuotationResponse | null,
): { tripId: string; batchId: string; seats: string; items: LineDraft[] } {
  if (existing) {
    return {
      tripId: existing.tripId,
      batchId: existing.batchId ?? '',
      seats: String(existing.seatCount),
      items: toLineDrafts(existing.items),
    };
  }

  const today = todayIst();
  const matchedTrip = lead?.interestedTripSlug
    ? trips.find((t) => t.slug === lead.interestedTripSlug)
    : undefined;
  const trip = matchedTrip ?? trips[0];
  const seatsNum = lead
    ? lead.headcount && lead.headcount > 0
      ? Math.min(lead.headcount, MAX_STAFF_SEATS)
      : seatsFromGroupSize(lead.groupSize)
    : 1;

  const openBatch = trip
    ? batches
        .filter((b) => b.tripId === trip.id && b.status === 'OPEN' && b.startDate >= today)
        .sort((a, b) => a.startDate.localeCompare(b.startDate))[0]
    : undefined;

  const unitPrice = openBatch?.priceInr ?? trip?.basePriceInr ?? 0;
  const label = trip ? `${trip.title} (per seat)` : 'Trek package (per seat)';

  return {
    tripId: trip?.id ?? '',
    batchId: openBatch?.id ?? '',
    seats: String(seatsNum),
    items: [
      {
        key: 'line-0',
        label,
        quantity: String(seatsNum),
        unitAmountInr: String(unitPrice),
      },
    ],
  };
}

/**
 * Create or edit a non-binding trip quotation.
 * The live total is an estimate until saved; the server recomputes the final total.
 */
export function QuotationEditor({
  trips,
  batches,
  getToken,
  initialLead,
  initialQuotation,
  onClose,
  onSaved,
}: QuotationEditorProps) {
  const titleId = useId();
  const designHintId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(true, dialogRef, onClose);

  const init = useMemo(
    () => initialTripAndBatch(trips, batches, initialLead, initialQuotation),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const defaultValidUntil = useMemo(() => addDaysIso(todayIst(), 7), []);

  const [customerName, setCustomerName] = useState(
    initialQuotation?.customerName ?? initialLead?.fullName ?? '',
  );
  const [customerPhone, setCustomerPhone] = useState(
    initialQuotation?.customerPhone ?? initialLead?.phone ?? '',
  );
  const [tripId, setTripId] = useState(init.tripId);
  const [batchId, setBatchId] = useState(init.batchId);
  const [seatCount, setSeatCount] = useState(init.seats);
  const [complimentarySeats, setComplimentarySeats] = useState(
    initialQuotation ? String(initialQuotation.complimentarySeats ?? 0) : '0',
  );
  const [items, setItems] = useState<LineDraft[]>(init.items);
  const [discountInr, setDiscountInr] = useState(
    initialQuotation ? String(initialQuotation.discountInr) : '0',
  );
  const [validUntil, setValidUntil] = useState(
    initialQuotation?.validUntil ?? defaultValidUntil,
  );
  const [note, setNote] = useState(initialQuotation?.note ?? '');
  const [design, setDesign] = useState<QuotationDesign>(initialQuotation?.design ?? 'SIMPLE');
  const [options, setOptions] = useState<OptionDraft[]>(() =>
    initialQuotation ? toOptionDrafts(initialQuotation) : [],
  );
  const [schedule, setSchedule] = useState<InstalmentDraft[]>(() =>
    initialQuotation ? toInstalmentDrafts(initialQuotation) : [],
  );
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tripBatches = useMemo(
    () => batches.filter((b) => b.tripId === tripId).sort((a, b) => a.startDate.localeCompare(b.startDate)),
    [batches, tripId],
  );

  const handleTripChange = (nextTripId: string) => {
    setTripId(nextTripId);
    setBatchId('');
    const nextTrip = trips.find((t) => t.id === nextTripId);
    if (nextTrip && !initialQuotation) {
      setItems((prev) =>
        prev.length === 1
          ? [
              {
                ...prev[0],
                label: `${nextTrip.title} (per seat)`,
                unitAmountInr: String(nextTrip.basePriceInr ?? 0),
              },
            ]
          : prev,
      );
    }
  };

  const handleBatchChange = (nextBatchId: string) => {
    setBatchId(nextBatchId);
    const chosen = batches.find((b) => b.id === nextBatchId);
    if (chosen && !initialQuotation) {
      setItems((prev) =>
        prev.length === 1
          ? [{ ...prev[0], unitAmountInr: String(chosen.priceInr) }]
          : prev,
      );
    }
  };

  const startOptions = () => {
    const first = {
      key: draftKey(),
      name: '',
      description: '',
      recommended: true,
      items: copyLines(items),
      discountInr,
    };
    setOptions([
      first,
      { ...first, key: draftKey(), recommended: false, items: copyLines(items) },
    ]);
  };

  const subtotalEstimate = subtotalOf(items);
  const discountNum = parseNonNegInt(discountInr);
  const estimatedTotal = subtotalEstimate - discountNum;
  const seatsNumEstimate = parsePosInt(seatCount, 1);
  const compNumEstimate = parseNonNegInt(complimentarySeats);
  const chargeableEstimate = Math.max(1, seatsNumEstimate - compNumEstimate);
  const perPersonEstimate = Math.floor(estimatedTotal / chargeableEstimate);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    const trimmedName = customerName.trim();
    if (!trimmedName) {
      setError('Customer name is required.');
      return;
    }
    if (!tripId) {
      setError('Please select a trip.');
      return;
    }
    const seatsNum = parsePosInt(seatCount, 0);
    if (seatsNum < 1 || seatsNum > 500) {
      setError('Seats must be between 1 and 500.');
      return;
    }
    const compNum = parseNonNegInt(complimentarySeats);
    if (compNum >= seatsNum) {
      setError('Complimentary seats must be less than total seats.');
      return;
    }
    const problem = offerError(items, discountInr, options, schedule);
    if (problem) {
      setError(problem);
      return;
    }

    setIsSaving(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const fields = {
        customerName: trimmedName,
        customerPhone: customerPhone.trim() || null,
        tripId,
        batchId: batchId || null,
        seatCount: seatsNum,
        complimentarySeats: compNum,
        validUntil,
        note: note.trim() || null,
        design,
        options: toOptionInputs(options),
        paymentSchedule: toInstalments(schedule),
        // With packages the server takes the items and total from the recommended one.
        ...(options.length === 0 && { items: toItems(items), discountInr: discountNum }),
      };
      const saved = initialQuotation
        ? await updateQuotation(token, initialQuotation.id, fields)
        : await createQuotation(token, {
            items: [],
            ...fields,
            leadId: initialLead?.id ?? null,
          });
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save quotation.');
    } finally {
      setIsSaving(false);
    }
  };

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-50 flex items-end justify-center bg-admin-gray-900/50 backdrop-blur-sm sm:items-center sm:p-4"
      role="presentation"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex h-[100dvh] w-full flex-col overflow-hidden bg-white shadow-2xl sm:h-auto sm:max-h-[92dvh] sm:max-w-2xl sm:rounded-2xl sm:border sm:border-admin-gray-200"
      >
        <header className="flex items-start justify-between gap-3 border-b border-admin-gray-200 px-4 py-3.5 sm:px-6">
          <div className="min-w-0">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gold-800">
              {initialQuotation ? `Edit ${initialQuotation.reference}` : 'New quotation'}
            </p>
            <h2 id={titleId} className="font-headline text-title-lg text-admin-gray-900">
              {initialQuotation ? 'Edit draft quotation' : 'Create quotation'}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close quotation editor"
            onClick={onClose}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-6">
            <div className="flex items-start gap-2 rounded-xl border border-amber-300/80 bg-amber-50 p-3 text-sm text-amber-950">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <p>This quotation does not hold seats. Seats are only reserved once a booking is created.</p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-admin-gray-700">Customer name</span>
                <input
                  type="text"
                  required
                  maxLength={150}
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-admin-gray-700">Phone (optional)</span>
                <input
                  type="tel"
                  inputMode="tel"
                  maxLength={32}
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="+91 98450 12345"
                  className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <label className="flex flex-col gap-1 sm:col-span-2">
                <span className="text-xs font-medium text-admin-gray-700">Trip</span>
                <select
                  required
                  value={tripId}
                  onChange={(e) => handleTripChange(e.target.value)}
                  className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                >
                  <option value="">Select a trip</option>
                  {trips.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-admin-gray-700">Seats</span>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={seatCount}
                  onChange={(e) => setSeatCount(digitsOnly(e.target.value))}
                  className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 font-mono text-base tabular-nums text-admin-gray-900"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-admin-gray-700">
                  Complimentary seats (not charged)
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={Math.max(0, seatsNumEstimate - 1)}
                  value={complimentarySeats}
                  onChange={(e) => {
                    const next = digitsOnly(e.target.value);
                    const seats = parsePosInt(seatCount, 1);
                    const before = seats - parseNonNegInt(complimentarySeats);
                    const after = Math.max(1, seats - parseNonNegInt(next));
                    // Keep the per-traveller line in step unless staff already changed its quantity.
                    setItems((prev) =>
                      prev.map((item, idx) =>
                        idx === 0 && parsePosInt(item.quantity, 0) === before
                          ? { ...item, quantity: String(after) }
                          : item,
                      ),
                    );
                    setComplimentarySeats(next);
                  }}
                  className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 font-mono text-base tabular-nums text-admin-gray-900"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-admin-gray-700">Batch (optional)</span>
                <select
                  value={batchId}
                  onChange={(e) => handleBatchChange(e.target.value)}
                  className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                >
                  <option value="">No specific batch</option>
                  {tripBatches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.batchCode} ({b.startDate}) — {formatInr(b.priceInr)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-admin-gray-700">Valid until</span>
                <input
                  type="date"
                  required
                  value={validUntil}
                  onChange={(e) => setValidUntil(e.target.value)}
                  className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                />
              </label>
            </div>

            {options.length > 0 ? (
              <PackageOptionsField
                options={options}
                onChange={setOptions}
                onSinglePrice={(kept) => {
                  setItems(kept.items);
                  setDiscountInr(kept.discountInr);
                  setOptions([]);
                }}
              />
            ) : (
              <>
                <LineItemsField lines={items} onChange={setItems} />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-admin-gray-700">Discount (₹)</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={discountInr}
                      onChange={(e) => setDiscountInr(digitsOnly(e.target.value))}
                      className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 font-mono text-base tabular-nums text-admin-gray-900"
                    />
                  </label>
                  <div className="flex flex-col justify-center rounded-xl border border-admin-gray-200 bg-admin-gray-50 px-4 py-2.5">
                    <span className="text-[11px] font-medium uppercase tracking-wide text-admin-gray-500">
                      Estimate until saved
                    </span>
                    <span
                      data-testid="quotation-estimate-total"
                      className={`font-mono text-xl font-bold tabular-nums ${
                        estimatedTotal < 0 ? 'text-error' : 'text-admin-gray-900'
                      }`}
                    >
                      {formatInr(estimatedTotal)}
                    </span>
                    <span className="text-[11px] text-admin-gray-500">
                      Subtotal {formatInr(subtotalEstimate)} − Discount {formatInr(discountNum)} ·{' '}
                      {formatInr(perPersonEstimate)}/person ({chargeableEstimate} chargeable)
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={startOptions}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-admin-gray-300 bg-white px-3 font-label text-xs font-semibold text-admin-gray-900 hover:bg-admin-gray-100"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Offer a choice of packages
                </button>
              </>
            )}

            <PaymentScheduleField schedule={schedule} onChange={setSchedule} />

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-admin-gray-700">PDF design</span>
              <select
                value={design}
                aria-describedby={designHintId}
                onChange={(e) => setDesign(e.target.value as QuotationDesign)}
                className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
              >
                <option value="SIMPLE">Simple itemised sheet</option>
                {BROCHURE_TEMPLATES.map((template) => (
                  <option key={template.key} value={template.key}>
                    {template.label} (with photos and itinerary)
                  </option>
                ))}
              </select>
            </label>
            <p id={designHintId} className="!mt-1 text-[11px] text-admin-gray-500">
              The design never changes a price or total.
            </p>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-admin-gray-700">Note (optional)</span>
              <textarea
                rows={2}
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Includes pickup from Kozhikode, excludes train fare."
                className="rounded-lg border border-admin-gray-300 bg-white px-3 py-2 text-base text-admin-gray-900"
              />
            </label>

          </div>

          {error && (
            <p
              role="alert"
              className="border-t border-error/40 bg-error-container/40 px-4 py-2 text-sm text-error sm:px-6"
            >
              {error}
            </p>
          )}
          <footer className="sticky bottom-0 flex flex-col-reverse gap-2 border-t border-admin-gray-200 bg-white px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:flex-row sm:justify-end sm:px-6">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-4 font-label text-label-md text-admin-gray-900 hover:bg-admin-gray-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="min-h-[44px] rounded-lg bg-admin-green-700 px-5 font-label text-label-md text-white hover:bg-admin-green-800 disabled:opacity-60"
            >
              {isSaving ? 'Saving…' : initialQuotation ? 'Save changes' : 'Save quotation'}
            </button>
          </footer>
        </form>
      </div>
    </div>,
    document.body,
  );
}
