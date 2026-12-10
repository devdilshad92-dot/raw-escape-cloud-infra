import { useEffect, useRef, useState } from 'react';
import { createAdminBatch, updateAdminBatch } from '../../services/adminCmsApi';
import type { AdminBatch, AdminTrip, BatchStatus } from '../../types/admin';
import { isBatchCompleted, todayIst } from '../../utils/batchLifecycle';
import { parseAdvanceDeposit, parseReferencePrice } from '../../utils/referencePrice';
import { MAX_VIBE_BADGES, parseVibeBadgesText, vibeBadgesToText } from '../../utils/vibeBadges';
import { DEFAULT_PAGE_SIZE, paginateItems, TablePagination } from './TablePagination';
import { AdminFinancePnlPanel } from './AdminFinancePnlPanel';
import { FieldLabel } from './InfoTip';
import {
  ADMIN_TABLE_ACTION_BTN,
  ADMIN_TABLE_TD,
  ADMIN_TABLE_TH,
  ADMIN_TABLE_THEAD_ROW,
  ADMIN_TABLE_TR,
  ADMIN_TABLE_WRAP,
  statusBadgeClass,
  StudioFormHeader,
} from './AdminFormPrimitives';

interface AdminBatchesSectionProps {
  batches: AdminBatch[];
  trips: AdminTrip[];
  canManageBatches: boolean;
  getToken: () => Promise<string | null>;
  onBatchesChange: (next: AdminBatch[]) => void;
}

const BATCH_STATUSES: BatchStatus[] = ['OPEN', 'FULL', 'CLOSED', 'CANCELLED'];

type BatchView = 'upcoming' | 'past';

const BATCH_VIEWS: { id: BatchView; label: string }[] = [
  { id: 'upcoming', label: 'Upcoming (Active)' },
  { id: 'past', label: 'Past & Completed' },
];

const COMPLETED_BADGE =
  'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide bg-stone-100 text-stone-600 border border-stone-200';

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
  const createFormRef = useRef<HTMLFormElement>(null);
  const [view, setView] = useState<BatchView>('upcoming');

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
  const today = todayIst();
  const pastBatches = batches.filter((b) => isBatchCompleted(b, today));
  const upcomingBatches = batches.filter((b) => !isBatchCompleted(b, today));
  // Past view shows the most recent departures first for audits.
  const visibleBatches =
    view === 'past'
      ? [...pastBatches].sort((a, b) => b.startDate.localeCompare(a.startDate))
      : upcomingBatches;

  const handleRepeatBatch = (batch: AdminBatch) => {
    setEditingBatchId(null);
    setTripId(batch.tripId);
    setBatchCode('');
    setStartDate('');
    setEndDate('');
    setPriceInr(String(batch.priceInr));
    setTotalSeats(String(batch.totalSeats));
    setOriginalPriceInr(batch.originalPriceInr != null ? String(batch.originalPriceInr) : '');
    setAdvanceAmountInr(batch.advanceAmountInr != null ? String(batch.advanceAmountInr) : '');
    setVibeBadgesText(vibeBadgesToText(batch.vibeBadges));
    setError(null);
    setStatusMessage(`Repeating ${batch.batchCode}: set a batch code and new dates, then add it.`);
    createFormRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };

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
      className="bg-white border border-stone-200/80 rounded-2xl p-6 sm:p-8 shadow-sm flex flex-col gap-6"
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
          ref={createFormRef}
          onSubmit={handleCreateBatch}
          className="scroll-mt-24 border-t border-stone-200/60 pt-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-gutter-md gap-y-gutter-sm items-end"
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

      <div role="tablist" aria-label="Batch timeline" className="flex flex-wrap gap-2">
        {BATCH_VIEWS.map((tab) => {
          const count = tab.id === 'past' ? pastBatches.length : upcomingBatches.length;
          const selected = view === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => {
                setView(tab.id);
                setCurrentPage(1);
              }}
              className={`min-h-[36px] px-4 rounded-full border font-label text-label-md transition-colors ${
                selected
                  ? 'bg-primary text-on-primary border-primary'
                  : 'bg-white text-on-surface-variant border-outline-variant hover:border-primary'
              }`}
            >
              {tab.label} <span className="tabular-nums opacity-80">({count})</span>
            </button>
          );
        })}
      </div>

      <div className={ADMIN_TABLE_WRAP}>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className={ADMIN_TABLE_THEAD_ROW}>
                <th className={ADMIN_TABLE_TH}>Trip</th>
                <th className={ADMIN_TABLE_TH}>Code</th>
                <th className={ADMIN_TABLE_TH}>Dates</th>
                <th className={ADMIN_TABLE_TH}>Price</th>
                <th className={ADMIN_TABLE_TH}>Booked / Held / Cap</th>
                <th className={ADMIN_TABLE_TH}>Status</th>
                {canManageBatches && <th className={`${ADMIN_TABLE_TH} text-right`}>Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 font-body text-body-sm">
              {visibleBatches.length === 0 && (
                <tr>
                  <td
                    colSpan={canManageBatches ? 7 : 6}
                    className="px-5 py-8 text-center text-stone-500"
                  >
                    {trips.length === 0
                      ? 'No departure batches yet. Add a destination first, then schedule its batches here.'
                      : view === 'past'
                        ? 'No past or completed batches yet.'
                        : 'No upcoming departure batches scheduled.'}
                  </td>
                </tr>
              )}
              {paginateItems(visibleBatches, currentPage, pageSize).map((batch) => (
                <tr key={batch.id} className={ADMIN_TABLE_TR}>
                  <td className={`${ADMIN_TABLE_TD} font-medium text-on-surface`}>
                    {tripTitleMap.get(batch.tripId) ?? batch.tripId}
                  </td>
                  <td className={`${ADMIN_TABLE_TD} font-mono text-primary`}>{batch.batchCode}</td>
                  <td className={`${ADMIN_TABLE_TD} font-mono text-stone-600`}>
                    {batch.startDate} → {batch.endDate}
                  </td>
                  <td className={`${ADMIN_TABLE_TD} font-mono tabular-nums`}>
                    {batch.originalPriceInr != null && (
                      <s className="block text-stone-400">
                        <span className="sr-only">Reference price </span>₹
                        {batch.originalPriceInr.toLocaleString('en-IN')}
                      </s>
                    )}
                    ₹{batch.priceInr.toLocaleString('en-IN')}
                    {batch.advanceAmountInr != null && (
                      <span className="block text-stone-500">
                        ₹{batch.advanceAmountInr.toLocaleString('en-IN')} advance
                      </span>
                    )}
                  </td>
                  <td className={`${ADMIN_TABLE_TD} font-mono tabular-nums`}>
                    {batch.bookedSeats} booked • {batch.reservedSeats} held / {batch.totalSeats}
                  </td>
                  <td className={ADMIN_TABLE_TD}>
                    {isBatchCompleted(batch, today) ? (
                      <span
                        className={COMPLETED_BADGE}
                        title={`Ended ${batch.endDate}; stored status ${batch.status}`}
                      >
                        COMPLETED
                      </span>
                    ) : (
                      <span className={statusBadgeClass(batch.status)}>{batch.status}</span>
                    )}
                  </td>
                  {canManageBatches && (
                    <td className={`${ADMIN_TABLE_TD} text-right whitespace-nowrap`}>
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
                        className={ADMIN_TABLE_ACTION_BTN}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRepeatBatch(batch)}
                        aria-label={`Repeat ${batch.batchCode}`}
                        className={`${ADMIN_TABLE_ACTION_BTN} ml-2`}
                      >
                        Repeat
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <TablePagination
        totalItems={visibleBatches.length}
        currentPage={currentPage}
        pageSize={pageSize}
        onPageChange={setCurrentPage}
        onPageSizeChange={setPageSize}
      />

      {editingBatchId && canManageBatches && (
        <form
          ref={editFormRef}
          onSubmit={handleSaveBatchEdit}
          className="scroll-mt-24 border-t border-stone-200/60 pt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-gutter-md gap-y-gutter-sm items-start"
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
            <FieldLabel
              htmlFor="batch-was-price"
              tip={
                'Optional "before" price for this batch, shown struck through. Must be higher than the batch price. Leave blank to remove it.'
              }
            >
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
            <FieldLabel
              htmlFor="batch-advance"
              tip={
                'Deposit per seat for this batch only. Replaces the trek default advance; leave blank to use the trek default. Ignored if it is not lower than the fare.'
              }
            >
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
            <FieldLabel
              htmlFor="batch-vibe-badges"
              tip={
                'Extra chips for this departure, e.g. Full Moon. They show before the trek badges on its card; cards show up to 4 in total. Comma-separated.'
              }
            >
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
            <FieldLabel
              htmlFor="batch-status"
              tip={
                'OPEN takes bookings. FULL is set automatically when seats run out and returns to OPEN when seats free up. CLOSED and CANCELLED stop new bookings.'
              }
            >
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
      <AdminFinancePnlPanel getToken={getToken} mode="full" />
    </section>
  );
}
