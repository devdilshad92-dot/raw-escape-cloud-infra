import { AlertCircle, Plus, Trash2, X } from 'lucide-react';
import { useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../../hooks/useFocusTrap';
import { createQuotation, updateQuotation } from '../../../services/customersApi';
import type { AdminBatch, AdminLead, AdminTrip } from '../../../types/admin';
import type { QuotationItem, QuotationResponse } from '../../../types/customers';
import { todayIst } from '../../../utils/batchLifecycle';
import { seatsFromGroupSize } from '../../../utils/deskPrefill';

interface QuotationEditorProps {
  trips: AdminTrip[];
  batches: AdminBatch[];
  getToken: () => Promise<string | null>;
  initialLead?: AdminLead | null;
  initialQuotation?: QuotationResponse | null;
  onClose: () => void;
  onSaved: (quotation: QuotationResponse) => void;
}

interface LineDraft {
  key: string;
  label: string;
  quantity: string;
  unitAmountInr: string;
}

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function parseNonNegInt(raw: string): number {
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function parsePosInt(raw: string, fallback = 1): number {
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n >= 1 ? n : fallback;
}

function formatInr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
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
      items: existing.items.map((it, idx) => ({
        key: `existing-${idx}`,
        label: it.label,
        quantity: String(it.quantity),
        unitAmountInr: String(it.unitAmountInr),
      })),
    };
  }

  const today = todayIst();
  const matchedTrip = lead?.interestedTripSlug
    ? trips.find((t) => t.slug === lead.interestedTripSlug)
    : undefined;
  const trip = matchedTrip ?? trips[0];
  const seatsNum = lead ? seatsFromGroupSize(lead.groupSize) : 1;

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
  const dialogRef = useRef<HTMLDivElement>(null);
  const lineSeqRef = useRef(1);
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
  const [items, setItems] = useState<LineDraft[]>(init.items);
  const [discountInr, setDiscountInr] = useState(
    initialQuotation ? String(initialQuotation.discountInr) : '0',
  );
  const [validUntil, setValidUntil] = useState(
    initialQuotation?.validUntil ?? defaultValidUntil,
  );
  const [note, setNote] = useState(initialQuotation?.note ?? '');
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

  const updateLine = (key: string, patch: Partial<LineDraft>) => {
    setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));
  };

  const addLine = () => {
    const idx = lineSeqRef.current;
    lineSeqRef.current += 1;
    setItems((prev) => [
      ...prev,
      { key: `line-${idx}`, label: '', quantity: '1', unitAmountInr: '0' },
    ]);
  };

  const removeLine = (key: string) => {
    setItems((prev) => (prev.length > 1 ? prev.filter((it) => it.key !== key) : prev));
  };

  const subtotalEstimate = items.reduce(
    (sum, it) => sum + parsePosInt(it.quantity, 0) * parseNonNegInt(it.unitAmountInr),
    0,
  );
  const discountNum = parseNonNegInt(discountInr);
  const estimatedTotal = subtotalEstimate - discountNum;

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
    const cleanedItems: QuotationItem[] = items
      .map((it) => ({
        label: it.label.trim(),
        quantity: parsePosInt(it.quantity, 0),
        unitAmountInr: parseNonNegInt(it.unitAmountInr),
      }));

    if (cleanedItems.some((it) => !it.label || it.quantity < 1)) {
      setError('Every line item needs a description and a quantity of at least 1.');
      return;
    }
    if (estimatedTotal < 0) {
      setError('Discount cannot exceed the subtotal.');
      return;
    }

    setIsSaving(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const saved = initialQuotation
        ? await updateQuotation(token, initialQuotation.id, {
            customerName: trimmedName,
            customerPhone: customerPhone.trim() || null,
            tripId,
            batchId: batchId || null,
            seatCount: seatsNum,
            items: cleanedItems,
            discountInr: discountNum,
            validUntil,
            note: note.trim() || null,
          })
        : await createQuotation(token, {
            leadId: initialLead?.id ?? null,
            customerName: trimmedName,
            customerPhone: customerPhone.trim() || null,
            tripId,
            batchId: batchId || null,
            seatCount: seatsNum,
            items: cleanedItems,
            discountInr: discountNum,
            validUntil,
            note: note.trim() || null,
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

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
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
                  onChange={(e) => setSeatCount(e.target.value.replace(/[^\d]/g, ''))}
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

            {/* Editable line items */}
            <fieldset className="space-y-2.5">
              <div className="flex items-center justify-between">
                <legend className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gray-600">
                  Line items
                </legend>
                <button
                  type="button"
                  onClick={addLine}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-admin-gray-300 bg-white px-3 font-label text-xs font-semibold text-admin-gray-900 hover:bg-admin-gray-100 md:min-h-[36px]"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add item
                </button>
              </div>
              <div className="space-y-2">
                {items.map((line, idx) => (
                  <div
                    key={line.key}
                    className="grid grid-cols-1 gap-2 rounded-xl border border-admin-gray-200 bg-admin-gray-50/60 p-3 sm:grid-cols-[1fr_5rem_7rem_auto]"
                  >
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium text-admin-gray-600">
                        Description {idx + 1}
                      </span>
                      <input
                        type="text"
                        required
                        maxLength={120}
                        value={line.label}
                        onChange={(e) => updateLine(line.key, { label: e.target.value })}
                        placeholder="e.g. Trek package per seat"
                        className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium text-admin-gray-600">Qty</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        required
                        value={line.quantity}
                        onChange={(e) =>
                          updateLine(line.key, { quantity: e.target.value.replace(/[^\d]/g, '') })
                        }
                        className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-2.5 font-mono text-base tabular-nums text-admin-gray-900"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium text-admin-gray-600">Unit (₹)</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        required
                        value={line.unitAmountInr}
                        onChange={(e) =>
                          updateLine(line.key, {
                            unitAmountInr: e.target.value.replace(/[^\d]/g, ''),
                          })
                        }
                        className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-2.5 font-mono text-base tabular-nums text-admin-gray-900"
                      />
                    </label>
                    <div className="flex items-end">
                      <button
                        type="button"
                        aria-label={`Remove line item ${idx + 1}`}
                        disabled={items.length <= 1}
                        onClick={() => removeLine(line.key)}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-admin-gray-200 bg-white text-admin-gray-600 hover:text-error disabled:opacity-40"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </fieldset>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-admin-gray-700">Discount (₹)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={discountInr}
                  onChange={(e) => setDiscountInr(e.target.value.replace(/[^\d]/g, ''))}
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
                  Subtotal {formatInr(subtotalEstimate)} − Discount {formatInr(discountNum)}
                </span>
              </div>
            </div>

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
