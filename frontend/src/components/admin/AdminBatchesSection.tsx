import { useEffect, useRef, useState } from 'react';
import { createAdminBatch, updateAdminBatch } from '../../services/adminCmsApi';
import type { AdminBatch, AdminTrip, BatchStatus } from '../../types/admin';
import { parseAdvanceDeposit, parseReferencePrice } from '../../utils/referencePrice';
import { MAX_VIBE_BADGES, parseVibeBadgesText, vibeBadgesToText } from '../../utils/vibeBadges';
import { DEFAULT_PAGE_SIZE, paginateItems, TablePagination } from './TablePagination';
import { FieldLabel } from './InfoTip';
import { StudioFormHeader } from './AdminFormPrimitives';

interface AdminBatchesSectionProps {
  batches: AdminBatch[];
  trips: AdminTrip[];
  canManageBatches: boolean;
  getToken: () => Promise<string | null>;
  onBatchesChange: (next: AdminBatch[]) => void;
}

const BATCH_STATUSES: BatchStatus[] = ['OPEN', 'FULL', 'CLOSED', 'CANCELLED'];

/**
 * Batch dates, pricing, and seat capacity management panel.
 */
export function AdminBatchesSection({
  batches,
  trips,
  canManageBatches,
  getToken,
  onBatchesChange,
}: AdminBatchesSectionProps) {
  const [tripId, setTripId] = useState<string>(trips[0]?.id ?? '');
  const [batchCode, setBatchCode] = useState<string>('');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [priceInr, setPriceInr] = useState<string>('2599');
  const [totalSeats, setTotalSeats] = useState<string>('20');
  const [originalPriceInr, setOriginalPriceInr] = useState<string>('');
  const [advanceAmountInr, setAdvanceAmountInr] = useState<string>('');
  const [vibeBadgesText, setVibeBadgesText] = useState<string>('');

  const [editingBatchId, setEditingBatchId] = useState<string | null>(null);
  const [editPriceInr, setEditPriceInr] = useState<string>('');
  const [editTotalSeats, setEditTotalSeats] = useState<string>('');
  const [editOriginalPriceInr, setEditOriginalPriceInr] = useState<string>('');
  const [editAdvanceAmountInr, setEditAdvanceAmountInr] = useState<string>('');
  const [editVibeBadgesText, setEditVibeBadgesText] = useState<string>('');
  const [editStatus, setEditStatus] = useState<BatchStatus>('OPEN');
  const editFormRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (editingBatchId) {
      editFormRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }
  }, [editingBatchId]);

  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tripTitleMap = new Map(trips.map((t) => [t.id, t.title]));

  const handleCreateBatch = async (event: React.FormEvent) => {
    event.preventDefault();
    const resolvedTripId = tripId || trips[0]?.id || '';
    if (!resolvedTripId || !batchCode.trim() || !startDate || !endDate) {
      setError('Trip, batch code, start date, and end date are required.');
      return;
    }
    const activePrice = Number(priceInr) || 0;
    const reference = parseReferencePrice(originalPriceInr, activePrice);
    if (!reference.ok) {
      setError(reference.error);
      return;
    }
    const advance = parseAdvanceDeposit(advanceAmountInr, activePrice);
    if (!advance.ok) {
      setError(advance.error);
      return;
    }
    const badges = parseVibeBadgesText(vibeBadgesText, 'Batch vibe badges');
    if (!badges.ok) {
      setError(badges.error);
      return;
    }

    setError(null);
    setStatusMessage(null);
    setIsBusy(true);

    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');

      const created = await createAdminBatch(token, {
        tripId: resolvedTripId,
        batchCode: batchCode.trim(),
        startDate,
        endDate,
        priceInr: activePrice,
        originalPriceInr: reference.value,
        advanceAmountInr: advance.value,
        totalSeats: Number(totalSeats) || 1,
        status: 'OPEN',
        isPublished: true,
        vibeBadges: badges.value,
      });

      onBatchesChange([...batches, created]);
      setBatchCode('');
      setOriginalPriceInr('');
      setAdvanceAmountInr('');
      setVibeBadgesText('');
      setStatusMessage(`Created ${created.batchCode}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create batch.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveBatchEdit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingBatchId) return;

    const reference = parseReferencePrice(editOriginalPriceInr, Number(editPriceInr));
    if (!reference.ok) {
      setError(reference.error);
      return;
    }
    const advance = parseAdvanceDeposit(editAdvanceAmountInr, Number(editPriceInr));
    if (!advance.ok) {
      setError(advance.error);
      return;
    }
    const badges = parseVibeBadgesText(editVibeBadgesText, 'Batch vibe badges');
    if (!badges.ok) {
      setError(badges.error);
      return;
    }

    setError(null);
    setStatusMessage(null);
    setIsBusy(true);

    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');

      const updated = await updateAdminBatch(token, editingBatchId, {
        priceInr: Number(editPriceInr),
        // Always sent so a blank field clears the reference price.
        originalPriceInr: reference.value,
        // Always sent so a blank field stops offering a deposit.
        advanceAmountInr: advance.value,
        totalSeats: Number(editTotalSeats),
        status: editStatus,
        // Always sent so a blank field clears the badges.
        vibeBadges: badges.value,
      });

      onBatchesChange(batches.map((b) => (b.id === updated.id ? updated : b)));
      setEditingBatchId(null);
      setStatusMessage(`Updated ${updated.batchCode}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update batch.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="batches-mgr-heading"
      className="p-3.5 sm:p-gutter-lg md:p-gutter-xl rounded-xl bg-surface-container-low border border-outline-variant flex flex-col gap-gutter-lg"
    >
      <div>
        <h2 id="batches-mgr-heading" className="font-headline text-headline-md text-on-surface">
          Batch &amp; Seat Capacity Management
        </h2>
        <p className="font-body text-body-md text-on-surface-variant">
          Schedule departure batches, adjust capacity limits, and monitor live booked/reserved
          seats.
        </p>
      </div>

      {statusMessage && (
        <p role="status" className="font-body text-body-md text-success">
          {statusMessage}
        </p>
      )}
      {error && (
        <p role="alert" className="font-body text-body-md text-error">
          {error}
        </p>
      )}

      {canManageBatches && (
        <form
          onSubmit={handleCreateBatch}
          className="studio-card grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-gutter-md gap-y-gutter-sm items-end"
        >
          <StudioFormHeader eyebrow="Batches & capacity" title="New departure batch" />
          <label className="md:col-span-2 lg:col-span-1 flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">Trip</span>
            <select
              value={tripId || trips[0]?.id || ''}
              onChange={(e) => setTripId(e.target.value)}
              className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-body text-body-sm"
            >
              {trips.map((trip) => (
                <option key={trip.id} value={trip.id}>
                  {trip.title}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">Batch Code</span>
            <input
              type="text"
              value={batchCode}
              onChange={(e) => setBatchCode(e.target.value)}
              placeholder="Batch #40"
              className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">Start Date</span>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">End Date</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-1">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Price ₹</span>
              <input
                type="number"
                min={0}
                value={priceInr}
                onChange={(e) => setPriceInr(e.target.value)}
                className="w-full min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Seats</span>
              <input
                type="number"
                min={1}
                value={totalSeats}
                onChange={(e) => setTotalSeats(e.target.value)}
                className="w-full min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
              />
            </label>
          </div>
          <div className="col-span-full flex flex-wrap items-end justify-between gap-gutter-sm">
            <label className="w-full sm:w-auto flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                Reference (was) price ₹ — optional
              </span>
              <input
                type="number"
                min={1}
                inputMode="numeric"
                value={originalPriceInr}
                onChange={(e) => setOriginalPriceInr(e.target.value)}
                placeholder="Leave blank for none"
                className="w-full min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                Advance deposit per seat ₹ — optional
              </span>
              <input
                type="number"
                min={1}
                inputMode="numeric"
                value={advanceAmountInr}
                onChange={(e) => setAdvanceAmountInr(e.target.value)}
                placeholder="Leave blank for full payment only"
                className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                Vibe badges — comma-separated, up to {MAX_VIBE_BADGES}
              </span>
              <input
                type="text"
                value={vibeBadgesText}
                onChange={(e) => setVibeBadgesText(e.target.value)}
                placeholder="e.g. Full Moon Batch"
                className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-body text-body-sm"
              />
            </label>
            <button
              type="submit"
              disabled={isBusy || trips.length === 0}
              className="min-h-[40px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-md disabled:opacity-60"
            >
              Add Batch
            </button>
          </div>
        </form>
      )}

      <div className="overflow-x-auto rounded-md border border-outline-variant bg-surface">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-outline-variant bg-surface-container-low font-label text-label-sm text-on-surface-variant">
              <th className="px-gutter-md py-gutter-sm">Trip</th>
              <th className="px-gutter-md py-gutter-sm">Code</th>
              <th className="px-gutter-md py-gutter-sm">Dates</th>
              <th className="px-gutter-md py-gutter-sm">Price</th>
              <th className="px-gutter-md py-gutter-sm">Booked / Held / Cap</th>
              <th className="px-gutter-md py-gutter-sm">Status</th>
              {canManageBatches && <th className="px-gutter-md py-gutter-sm text-right">Edit</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-outline-variant font-body text-body-sm">
            {batches.length === 0 && (
              <tr>
                <td
                  colSpan={canManageBatches ? 7 : 6}
                  className="px-gutter-md py-gutter-lg text-center text-on-surface-variant"
                >
                  {trips.length === 0
                    ? 'No departure batches yet. Add a destination first, then schedule its batches here.'
                    : 'No departure batches scheduled yet.'}
                </td>
              </tr>
            )}
            {paginateItems(batches, currentPage, pageSize).map((batch) => (
              <tr key={batch.id}>
                <td className="px-gutter-md py-gutter-sm font-medium text-on-surface">
                  {tripTitleMap.get(batch.tripId) ?? batch.tripId}
                </td>
                <td className="px-gutter-md py-gutter-sm font-mono text-primary">
                  {batch.batchCode}
                </td>
                <td className="px-gutter-md py-gutter-sm font-mono text-on-surface-variant">
                  {batch.startDate} → {batch.endDate}
                </td>
                <td className="px-gutter-md py-gutter-sm font-mono tabular-nums">
                  {batch.originalPriceInr != null && (
                    <s className="block text-on-surface-variant">
                      <span className="sr-only">Reference price </span>₹
                      {batch.originalPriceInr.toLocaleString('en-IN')}
                    </s>
                  )}
                  ₹{batch.priceInr.toLocaleString('en-IN')}
                  {batch.advanceAmountInr != null && (
                    <span className="block text-on-surface-variant">
                      ₹{batch.advanceAmountInr.toLocaleString('en-IN')} advance
                    </span>
                  )}
                </td>
                <td className="px-gutter-md py-gutter-sm font-mono tabular-nums">
                  {batch.bookedSeats} booked • {batch.reservedSeats} held / {batch.totalSeats}
                </td>
                <td className="px-gutter-md py-gutter-sm font-mono">{batch.status}</td>
                {canManageBatches && (
                  <td className="px-gutter-md py-gutter-sm text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingBatchId(batch.id);
                        setEditPriceInr(String(batch.priceInr));
                        setEditTotalSeats(String(batch.totalSeats));
                        setEditOriginalPriceInr(
                          batch.originalPriceInr != null ? String(batch.originalPriceInr) : '',
                        );
                        setEditAdvanceAmountInr(
                          batch.advanceAmountInr != null ? String(batch.advanceAmountInr) : '',
                        );
                        setEditStatus((batch.status as BatchStatus) || 'OPEN');
                        setEditVibeBadgesText(vibeBadgesToText(batch.vibeBadges));
                      }}
                      className="px-gutter-sm py-1 rounded border border-outline-variant bg-surface-container-low font-label text-label-sm"
                    >
                      Edit
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <TablePagination
        totalItems={batches.length}
        currentPage={currentPage}
        pageSize={pageSize}
        onPageChange={setCurrentPage}
        onPageSizeChange={setPageSize}
      />

      {editingBatchId && canManageBatches && (
        <form
          ref={editFormRef}
          onSubmit={handleSaveBatchEdit}
          className="scroll-mt-24 studio-card grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-gutter-md gap-y-gutter-sm items-start"
        >
          <StudioFormHeader eyebrow="Batches & capacity" title="Edit batch" />
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">Price (INR)</span>
            <input
              type="number"
              min={0}
              value={editPriceInr}
              onChange={(e) => setEditPriceInr(e.target.value)}
              className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
            />
          </label>
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor="batch-was-price" tip={'Optional "before" price for this batch, shown struck through. Must be higher than the batch price. Leave blank to remove it.'}>
              Was price (INR)
            </FieldLabel>
            <input
              id="batch-was-price"
              type="number"
              min={1}
              inputMode="numeric"
              value={editOriginalPriceInr}
              onChange={(e) => setEditOriginalPriceInr(e.target.value)}
              className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
            />
          </div>
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor="batch-advance" tip={'Deposit per seat for this batch only. Replaces the trek default advance; leave blank to use the trek default. Ignored if it is not lower than the fare.'}>
              Advance per seat (INR)
            </FieldLabel>
            <input
              id="batch-advance"
              type="number"
              min={1}
              inputMode="numeric"
              value={editAdvanceAmountInr}
              onChange={(e) => setEditAdvanceAmountInr(e.target.value)}
              className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
            />
          </div>
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor="batch-vibe-badges" tip={'Extra chips for this departure, e.g. Full Moon. They show before the trek badges on its card; cards show up to 4 in total. Comma-separated.'}>
              Vibe badges
            </FieldLabel>
            <input
              id="batch-vibe-badges"
              type="text"
              value={editVibeBadgesText}
              onChange={(e) => setEditVibeBadgesText(e.target.value)}
              className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-body text-body-sm"
            />
          </div>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">Total Seats</span>
            <input
              type="number"
              min={1}
              value={editTotalSeats}
              onChange={(e) => setEditTotalSeats(e.target.value)}
              className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
            />
          </label>
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor="batch-status" tip={'OPEN takes bookings. FULL is set automatically when seats run out and returns to OPEN when seats free up. CLOSED and CANCELLED stop new bookings.'}>
              Status
            </FieldLabel>
            <select
              id="batch-status"
              value={editStatus}
              onChange={(e) => setEditStatus(e.target.value as BatchStatus)}
              className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
            >
              {BATCH_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>
          <p className="sm:col-span-2 lg:col-span-3 font-body text-body-sm text-on-surface-variant">
            Leave was price, advance or vibe badges blank to clear them.
          </p>
          <div className="col-span-full studio-actions">
            <button
              type="submit"
              disabled={isBusy}
              className="min-h-[40px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-md"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setEditingBatchId(null)}
              className="min-h-[40px] px-3 rounded-md border border-outline-variant font-label text-label-md"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

