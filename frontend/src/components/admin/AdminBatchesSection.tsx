import { useEffect, useMemo, useRef, useState } from 'react';
import {
  assignAdminBatchCoordinator,
  createAdminBatch,
  fetchAdminBatchCoordinators,
  updateAdminBatch,
} from '../../services/adminCmsApi';
import { checkCoordinatorWarnings } from '../../services/staffOpsApi';
import type {
  AdminBatch,
  AdminBookingSummary,
  AdminCoordinatorOption,
  AdminTrip,
  BatchStatus,
} from '../../types/admin';
import type { CoordinatorWarning } from '../../types/staffOps';
import {
  isBatchCompleted,
  isoToIstDateTimeInput,
  istDateTimeInputToIso,
  todayIst,
} from '../../utils/batchLifecycle';
import { parseAdvanceDeposit, parseReferencePrice } from '../../utils/referencePrice';
import { MAX_VIBE_BADGES, parseVibeBadgesText, vibeBadgesToText } from '../../utils/vibeBadges';
import { DEFAULT_PAGE_SIZE, paginateItems, TablePagination } from './TablePagination';
import { AdminBatchLedgerDrawer } from './AdminFinancePnlPanel';
import { BatchCalendar } from './BatchCalendar';
import { RepeatBatchDialog } from './RepeatBatchDialog';
import { FieldLabel } from './InfoTip';
import {
  ADMIN_TABLE_ACTION_BTN,
  ADMIN_TABLE_TH,
  ADMIN_TABLE_THEAD_ROW,
  RT_TABLE,
  RT_TBODY,
  RT_TD,
  RT_TD_ACTIONS,
  RT_TD_TITLE,
  RT_THEAD,
  RT_TR,
  RT_WRAP,
  statusBadgeClass,
  StudioFormHeader,
} from './AdminFormPrimitives';
import { isTravelling } from '../../utils/bookingStatus';

interface AdminBatchesSectionProps {
  batches: AdminBatch[];
  trips: AdminTrip[];
  /** Loaded bookings, used for per-batch forest-permit progress (optional). */
  bookings?: AdminBookingSummary[];
  canManageBatches: boolean;
  canManageExpenses?: boolean;
  canManageOverheads?: boolean;
  getToken: () => Promise<string | null>;
  onBatchesChange: (next: AdminBatch[]) => void;
  onOpenDeparture?: (batchId: string) => void;
}

const BATCH_STATUSES: BatchStatus[] = ['OPEN', 'FULL', 'CLOSED', 'CANCELLED'];

type BatchView = 'upcoming' | 'past';

const BATCH_VIEWS: { id: BatchView; label: string }[] = [
  { id: 'upcoming', label: 'Upcoming (Active)' },
  { id: 'past', label: 'Past & Completed' },
];

const COMPLETED_BADGE =
  'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide bg-admin-gray-100 text-admin-gray-600 border border-admin-gray-200';

/**
 * Batch dates, pricing, and seat capacity management panel.
 */
export function AdminBatchesSection({
  batches,
  trips,
  bookings = [],
  canManageBatches,
  canManageExpenses = false,
  canManageOverheads = false,
  getToken,
  onBatchesChange,
  onOpenDeparture,
}: AdminBatchesSectionProps) {
  // Seats on confirmed bookings, and how many of those have their forest permit taken.
  const permitByBatch = useMemo(() => {
    const map = new Map<string, { taken: number; total: number }>();
    for (const b of bookings) {
      if (!isTravelling(b.status)) continue;
      const row = map.get(b.batchId) ?? { taken: 0, total: 0 };
      row.total += b.seatCount;
      if (b.forestPermitTaken) row.taken += b.seatCount;
      map.set(b.batchId, row);
    }
    return map;
  }, [bookings]);

  // Batch coordinators (trek leaders / operations managers) and overlap/time-off warnings per batch.
  const [coordinators, setCoordinators] = useState<AdminCoordinatorOption[]>([]);
  const [coordinatorNotes, setCoordinatorNotes] = useState<Record<string, string[]>>({});
  const [coordinatorBusyId, setCoordinatorBusyId] = useState<string | null>(null);
  const [pendingCoordinator, setPendingCoordinator] = useState<{
    batchId: string;
    coordinatorId: string;
    warnings: CoordinatorWarning[];
  } | null>(null);
  const coordinatorName = useMemo(
    () => new Map(coordinators.map((c) => [c.id, c.fullName])),
    [coordinators],
  );
  useEffect(() => {
    if (!canManageBatches) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await getToken();
        if (!token) return;
        const options = await fetchAdminBatchCoordinators(token, controller.signal);
        if (Array.isArray(options)) setCoordinators(options);
      } catch {
        // Optional: the picker simply stays empty if this fails.
      }
    })();
    return () => controller.abort();
  }, [canManageBatches, getToken]);

  const commitCoordinator = async (batch: AdminBatch, coordinatorId: string) => {
    setCoordinatorBusyId(batch.id);
    setPendingCoordinator(null);
    try {
      const token = await getToken();
      if (!token) return;
      const result = await assignAdminBatchCoordinator(token, batch.id, coordinatorId || null);
      onBatchesChange(batches.map((b) => (b.id === batch.id ? result.batch : b)));
      setCoordinatorNotes((prev) => ({ ...prev, [batch.id]: result.warnings }));
    } catch (err) {
      setCoordinatorNotes((prev) => ({
        ...prev,
        [batch.id]: [err instanceof Error ? err.message : 'Unable to assign the coordinator.'],
      }));
    } finally {
      setCoordinatorBusyId(null);
    }
  };

  const handleAssignCoordinator = async (batch: AdminBatch, coordinatorId: string) => {
    if (!coordinatorId) {
      await commitCoordinator(batch, '');
      return;
    }
    setCoordinatorBusyId(batch.id);
    try {
      const token = await getToken();
      if (!token) return;
      const warnings = await checkCoordinatorWarnings(token, batch.id, coordinatorId);
      if (warnings.length > 0) {
        setPendingCoordinator({ batchId: batch.id, coordinatorId, warnings });
        setCoordinatorBusyId(null);
        return;
      }
      await commitCoordinator(batch, coordinatorId);
    } catch {
      // If pre-check fails, proceed with assignment directly (API warns and never blocks).
      await commitCoordinator(batch, coordinatorId);
    }
  };
  const [tripId, setTripId] = useState<string>(trips[0]?.id ?? '');
  const [batchCode, setBatchCode] = useState<string>('');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [priceInr, setPriceInr] = useState<string>('2599');
  const [totalSeats, setTotalSeats] = useState<string>('20');
  const [originalPriceInr, setOriginalPriceInr] = useState<string>('');
  const [advanceAmountInr, setAdvanceAmountInr] = useState<string>('');
  const [vibeBadgesText, setVibeBadgesText] = useState<string>('');
  const [blockedSeats, setBlockedSeats] = useState<string>('0');
  const [blockedSeatsNote, setBlockedSeatsNote] = useState<string>('');
  const [bookingClosesAt, setBookingClosesAt] = useState<string>('');

  const [editingBatchId, setEditingBatchId] = useState<string | null>(null);
  const [editPriceInr, setEditPriceInr] = useState<string>('');
  const [editTotalSeats, setEditTotalSeats] = useState<string>('');
  const [editOriginalPriceInr, setEditOriginalPriceInr] = useState<string>('');
  const [editAdvanceAmountInr, setEditAdvanceAmountInr] = useState<string>('');
  const [editVibeBadgesText, setEditVibeBadgesText] = useState<string>('');
  const [editBlockedSeats, setEditBlockedSeats] = useState<string>('0');
  const [editBlockedSeatsNote, setEditBlockedSeatsNote] = useState<string>('');
  const [editBookingClosesAt, setEditBookingClosesAt] = useState<string>('');
  const [editStatus, setEditStatus] = useState<BatchStatus>('OPEN');
  const editFormRef = useRef<HTMLFormElement>(null);
  const createFormRef = useRef<HTMLFormElement>(null);
  const createCardRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<BatchView>('upcoming');
  const [displayMode, setDisplayMode] = useState<'list' | 'month'>('list');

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
  const [ledgerBatch, setLedgerBatch] = useState<AdminBatch | null>(null);
  const [repeatSourceBatch, setRepeatSourceBatch] = useState<AdminBatch | null>(null);

  const tripTitleMap = new Map(trips.map((t) => [t.id, t.title]));
  const tripPermitMap = new Map(trips.map((t) => [t.id, Boolean(t.requiresPermit)]));
  const today = todayIst();
  const pastBatches = batches.filter((b) => isBatchCompleted(b, today));
  const upcomingBatches = batches.filter((b) => !isBatchCompleted(b, today));
  // Past view shows the most recent departures first for audits.
  const visibleBatches =
    view === 'past'
      ? [...pastBatches].sort((a, b) => b.startDate.localeCompare(a.startDate))
      : upcomingBatches;

  const handleRepeatBatch = (batch: AdminBatch) => {
    setError(null);
    setStatusMessage(null);
    setRepeatSourceBatch(batch);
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

      const parsedBlocked = Math.max(0, Number.parseInt(blockedSeats || '0', 10) || 0);
      const created = await createAdminBatch(token, {
        tripId: resolvedTripId,
        batchCode: batchCode.trim(),
        startDate,
        endDate,
        priceInr: activePrice,
        originalPriceInr: reference.value,
        advanceAmountInr: advance.value,
        totalSeats: Number(totalSeats) || 1,
        blockedSeats: parsedBlocked,
        blockedSeatsNote: blockedSeatsNote.trim() || null,
        bookingClosesAt: istDateTimeInputToIso(bookingClosesAt),
        status: 'OPEN',
        isPublished: true,
        vibeBadges: badges.value,
      });

      onBatchesChange([...batches, created]);
      setBatchCode('');
      setOriginalPriceInr('');
      setAdvanceAmountInr('');
      setVibeBadgesText('');
      setBlockedSeats('0');
      setBlockedSeatsNote('');
      setBookingClosesAt('');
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

      const parsedEditBlocked = Math.max(0, Number.parseInt(editBlockedSeats || '0', 10) || 0);
      const updated = await updateAdminBatch(token, editingBatchId, {
        priceInr: Number(editPriceInr),
        // Always sent so a blank field clears the reference price.
        originalPriceInr: reference.value,
        // Always sent so a blank field stops offering a deposit.
        advanceAmountInr: advance.value,
        totalSeats: Number(editTotalSeats),
        blockedSeats: parsedEditBlocked,
        blockedSeatsNote: editBlockedSeatsNote.trim() || null,
        bookingClosesAt: istDateTimeInputToIso(editBookingClosesAt),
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
    <section aria-labelledby="batches-mgr-heading" className="flex flex-col gap-6">
      {(statusMessage || error) && (
        <div className="flex flex-col gap-1">
          {statusMessage && (
            <p
              role="status"
              className="rounded-xl bg-admin-green-100 px-4 py-2.5 font-body text-body-md text-admin-green-700"
            >
              {statusMessage}
            </p>
          )}
          {error && (
            <p role="alert" className="rounded-xl bg-error-container px-4 py-2.5 font-body text-body-md text-danger-ink">
              {error}
            </p>
          )}
        </div>
      )}

      <div className="studio-card flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2
              id="batches-mgr-heading"
              className="font-admin-display text-[22px] leading-7 font-bold tracking-tight text-admin-gray-900"
            >
              Departure Batches
            </h2>
            <p className="mt-1 font-body text-body-md text-admin-gray-600">
              Live occupancy and forest-permit progress for every departure.
            </p>
          </div>
          {canManageBatches && (
            <button
              type="button"
              onClick={() => {
                createCardRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
                createCardRef.current?.querySelector('select')?.focus({ preventScroll: true });
              }}
              className="min-h-[40px] rounded-xl bg-admin-green-700 px-4 font-label text-label-sm text-white"
            >
              + New Batch
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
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
              className={`min-h-[38px] px-4 rounded-full border font-label text-label-sm transition-colors ${
                selected
                  ? 'bg-admin-green-700 text-white border-admin-green-700'
                  : 'bg-white text-admin-gray-700 border-admin-gray-300 hover:border-admin-green-700'
              }`}
            >
              {tab.label} <span className="tabular-nums opacity-80">({count})</span>
            </button>
          );
        })}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Batch display mode"
              className="inline-flex rounded-full border border-admin-gray-200 bg-white p-1"
            >
              {(['list', 'month'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={displayMode === mode}
                  onClick={() => setDisplayMode(mode)}
                  className={`min-h-[44px] sm:min-h-[36px] rounded-full px-3.5 font-label text-label-sm transition-colors ${
                    displayMode === mode
                      ? 'bg-admin-green-700 text-white'
                      : 'text-admin-gray-700 hover:text-admin-gray-900'
                  }`}
                >
                  {mode === 'list' ? 'List' : 'Month'}
                </button>
              ))}
            </div>
            <span className="rounded-full bg-admin-gold-50 px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-admin-gold-800">
              {visibleBatches.length} {view === 'past' ? 'past' : 'active'} batch
              {visibleBatches.length === 1 ? '' : 'es'}
            </span>
          </div>
        </div>

        {displayMode === 'month' ? (
          <BatchCalendar
            batches={batches}
            trips={trips}
            onOpenDeparture={onOpenDeparture}
          />
        ) : (
        <>
        <div className={RT_WRAP}>
        <div className="overflow-x-auto">
          <table className={RT_TABLE}>
            <thead className={RT_THEAD}>
              <tr className={ADMIN_TABLE_THEAD_ROW}>
                <th className={ADMIN_TABLE_TH}>Trip &amp; Batch</th>
                <th className={ADMIN_TABLE_TH}>Price</th>
                <th className={ADMIN_TABLE_TH}>Occupancy</th>
                <th className={ADMIN_TABLE_TH}>Forest Permit Progress</th>
                <th className={ADMIN_TABLE_TH}>Status</th>
                {(canManageBatches || canManageExpenses) && (
                  <th className={`${ADMIN_TABLE_TH} text-right`}>Actions</th>
                )}
              </tr>
            </thead>
            <tbody className={`${RT_TBODY} font-body text-body-sm`}>
              {visibleBatches.length === 0 && (
                <tr className="block md:table-row">
                  <td
                    colSpan={canManageBatches || canManageExpenses ? 6 : 5}
                    className="block md:table-cell px-5 py-8 text-center text-admin-gray-500"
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
                <tr key={batch.id} className={RT_TR}>
                  <td className={`${RT_TD_TITLE} text-admin-gray-900`.trim()}>
                    <span className="block font-semibold">
                      {tripTitleMap.get(batch.tripId) ?? batch.tripId} •{' '}
                      <span className="font-mono">{batch.batchCode}</span>
                    </span>
                    <span className="block font-mono text-[12px] font-normal text-admin-gray-500 tabular-nums">
                      {batch.startDate} → {batch.endDate}
                    </span>
                    {batch.coordinatorAdminId && coordinatorName.has(batch.coordinatorAdminId) && (
                      <span className="mt-1 block text-[12px] font-normal text-admin-gray-600">
                        Coordinator: {coordinatorName.get(batch.coordinatorAdminId)}
                      </span>
                    )}
                    {(coordinatorNotes[batch.id] ?? []).map((note) => (
                      <span
                        key={note}
                        role="alert"
                        className="mt-1 block rounded-lg bg-amber-50 px-2 py-1 text-[12px] font-normal text-amber-800"
                      >
                        {note}
                      </span>
                    ))}
                  </td>
                  <td data-label="Price" className={`${RT_TD} font-mono tabular-nums`}>
                    {batch.originalPriceInr != null && (
                      <s className="block text-admin-gray-400">
                        <span className="sr-only">Reference price </span>₹
                        {batch.originalPriceInr.toLocaleString('en-IN')}
                      </s>
                    )}
                    ₹{batch.priceInr.toLocaleString('en-IN')}
                    {batch.advanceAmountInr != null && (
                      <span className="block text-admin-gray-500">
                        ₹{batch.advanceAmountInr.toLocaleString('en-IN')} advance
                      </span>
                    )}
                  </td>
                  <td data-label="Occupancy" className={`${RT_TD} tabular-nums`}>
                    <div className="flex min-w-0 flex-col items-end gap-1 md:items-start">
                    <span className="font-semibold text-admin-gray-900">
                      {batch.bookedSeats}/{batch.totalSeats} booked
                    </span>
                    {batch.reservedSeats > 0 && (
                      <span className="block font-mono text-[12px] text-admin-gray-500">
                        {batch.reservedSeats} held
                      </span>
                    )}
                    {(batch.blockedSeats ?? 0) > 0 && (
                      <span className="inline-flex whitespace-nowrap items-center rounded-full bg-admin-gold-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-admin-gold-800">
                        {batch.blockedSeats} held back
                      </span>
                    )}
                    {batch.bookingClosed && (
                      <span className="inline-flex whitespace-nowrap items-center rounded-full bg-admin-gray-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-admin-gray-700">
                        Online closed
                      </span>
                    )}
                    </div>
                  </td>
                  <td data-label="Forest Permit" className={RT_TD}>
                    {(() => {
                      if (!tripPermitMap.get(batch.tripId)) {
                        return <span className="text-admin-gray-500">Not required</span>;
                      }
                      const permit = permitByBatch.get(batch.id) ?? { taken: 0, total: 0 };
                      if (permit.total === 0) {
                        return <span className="text-admin-gray-500">No confirmed seats</span>;
                      }
                      const pct = Math.round((permit.taken / permit.total) * 100);
                      return (
                        <div className="flex min-w-[9rem] flex-col gap-1">
                          <span className="text-[13px] font-semibold tabular-nums text-admin-gray-900">
                            {permit.taken}/{permit.total} Permits Taken
                          </span>
                          <span
                            role="progressbar"
                            aria-label={`Forest permits for ${batch.batchCode}`}
                            aria-valuemin={0}
                            aria-valuemax={permit.total}
                            aria-valuenow={permit.taken}
                            className="block h-1.5 w-full overflow-hidden rounded-full bg-admin-gray-100"
                          >
                            <span
                              className={`block h-full rounded-full ${pct === 100 ? 'bg-admin-green-600' : 'bg-amber-500'}`}
                              style={{ width: `${pct}%` }}
                            />
                          </span>
                        </div>
                      );
                    })()}
                  </td>
                  <td data-label="Status" className={RT_TD}>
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
                  {(canManageBatches || canManageExpenses) && (
                    <td className={RT_TD_ACTIONS}>
                      {canManageBatches && (
                        <>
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
                              setEditBlockedSeats(String(batch.blockedSeats ?? 0));
                              setEditBlockedSeatsNote(batch.blockedSeatsNote ?? '');
                              setEditBookingClosesAt(isoToIstDateTimeInput(batch.bookingClosesAt));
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
                            Repeat Batch
                          </button>
                        </>
                      )}
                      {canManageExpenses && (
                        <button
                          type="button"
                          onClick={() => setLedgerBatch(batch)}
                          aria-label={`Batch expenses for ${batch.batchCode}`}
                          className={`${ADMIN_TABLE_ACTION_BTN} ml-2`}
                        >
                          Expenses
                        </button>
                      )}
                      {canManageBatches && coordinators.length > 0 && (
                        <div className="mt-2 flex w-full flex-col gap-1 text-left">
                          <label className="flex w-full flex-col gap-1 text-left text-[11px] font-semibold uppercase tracking-wide text-admin-gray-500">
                            Coordinator
                            <select
                              value={
                                pendingCoordinator?.batchId === batch.id
                                  ? pendingCoordinator.coordinatorId
                                  : batch.coordinatorAdminId ?? ''
                              }
                              disabled={coordinatorBusyId === batch.id}
                              onChange={(e) => void handleAssignCoordinator(batch, e.target.value)}
                              aria-label={`Coordinator for ${batch.batchCode}`}
                              className="min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white pl-2 pr-9 text-base font-normal normal-case tracking-normal text-admin-gray-900 md:min-h-0 md:py-1.5 md:text-sm"
                            >
                              <option value="">Unassigned</option>
                              {coordinators.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.fullName}
                                </option>
                              ))}
                            </select>
                          </label>
                          {pendingCoordinator?.batchId === batch.id && (
                            <div
                              role="alert"
                              className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs font-normal text-amber-900"
                            >
                              {pendingCoordinator.warnings.map((w, idx) => (
                                <p key={`${w.kind}-${idx}`}>{w.message}</p>
                              ))}
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  disabled={coordinatorBusyId === batch.id}
                                  onClick={() =>
                                    void commitCoordinator(batch, pendingCoordinator.coordinatorId)
                                  }
                                  className="min-h-[44px] flex-1 rounded-lg bg-admin-green-700 px-2.5 text-xs font-semibold text-white md:min-h-[34px]"
                                >
                                  Assign anyway
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPendingCoordinator(null)}
                                  className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-2.5 text-xs font-semibold text-admin-gray-700 md:min-h-[34px]"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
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
        </>
        )}
      </div>

      {canManageBatches && (
      <div ref={createCardRef} className="studio-card scroll-mt-28 flex flex-col gap-5">
        <div>
          <h3 className="font-admin-display text-lg font-semibold tracking-tight text-admin-gray-900">
            New Departure Batch
          </h3>
          <p className="mt-1 font-body text-body-md text-admin-gray-600">
            Schedule a departure with its dates, price and seat capacity.
          </p>
        </div>

        {(
          <form
            ref={createFormRef}
            onSubmit={handleCreateBatch}
            className="scroll-mt-24 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end"
          >
            <label className="flex flex-col gap-1.5">
              <span className="font-label text-label-sm font-semibold text-admin-gray-800">Trip</span>
              <select value={tripId || trips[0]?.id || ''} onChange={(e) => setTripId(e.target.value)}>
                {trips.map((trip) => (
                  <option key={trip.id} value={trip.id}>
                    {trip.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="font-label text-label-sm font-semibold text-admin-gray-800">Batch Code</span>
              <input
                type="text"
                value={batchCode}
                onChange={(e) => setBatchCode(e.target.value)}
                placeholder="Batch #40"
                className="font-mono"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="font-label text-label-sm font-semibold text-admin-gray-800">Start Date</span>
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="font-label text-label-sm font-semibold text-admin-gray-800">End Date</span>
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="font-label text-label-sm font-semibold text-admin-gray-800">Price ₹</span>
              <input type="number" min={0} value={priceInr} onChange={(e) => setPriceInr(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="font-label text-label-sm font-semibold text-admin-gray-800">Seats</span>
              <input
                type="number"
                min={1}
                value={totalSeats}
                onChange={(e) => setTotalSeats(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="font-label text-label-sm font-semibold text-admin-gray-800">Vibe badges — comma-separated, up to {MAX_VIBE_BADGES}</span>
              <input
                type="text"
                value={vibeBadgesText}
                onChange={(e) => setVibeBadgesText(e.target.value)}
                placeholder="e.g. Full Moon Batch"
              />
            </label>
            <button
              type="submit"
              disabled={isBusy || trips.length === 0}
              className="min-h-[44px] px-6 rounded-xl bg-admin-green-700 text-white font-label text-label-lg shadow-sm disabled:opacity-60"
            >
              Add Batch
            </button>
            <div className="col-span-full mt-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 border-t border-admin-gray-200 pt-4">
              <p className="col-span-full font-mono text-[11px] uppercase tracking-[0.06em] text-admin-green-500">
                Optional pricing
              </p>
              <label className="flex flex-col gap-1.5">
                <span className="font-label text-label-sm font-semibold text-admin-gray-800">Reference (was) price ₹ — optional</span>
                <input
                  type="number"
                  min={1}
                  inputMode="numeric"
                  value={originalPriceInr}
                  onChange={(e) => setOriginalPriceInr(e.target.value)}
                  placeholder="Leave blank for none"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="font-label text-label-sm font-semibold text-admin-gray-800">Advance deposit per seat ₹ — optional</span>
                <input
                  type="number"
                  min={1}
                  inputMode="numeric"
                  value={advanceAmountInr}
                  onChange={(e) => setAdvanceAmountInr(e.target.value)}
                  placeholder="Leave blank for full payment only"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="font-label text-label-sm font-semibold text-admin-gray-800">Seats held back</span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  inputMode="numeric"
                  value={blockedSeats}
                  onChange={(e) => setBlockedSeats(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="font-label text-label-sm font-semibold text-admin-gray-800">Held back note (staff only)</span>
                <input
                  type="text"
                  maxLength={160}
                  value={blockedSeatsNote}
                  onChange={(e) => setBlockedSeatsNote(e.target.value)}
                  placeholder="Optional reason"
                />
              </label>
              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="new-batch-closes" className="font-label text-label-sm font-semibold text-admin-gray-800">
                    Online booking closes (IST)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                  id="new-batch-closes"
                      type="datetime-local"
                      value={bookingClosesAt}
                      onChange={(e) => setBookingClosesAt(e.target.value)}
                      className="min-h-[44px] min-w-0 flex-1"
                    />
                    {bookingClosesAt && (
                      <button
                        type="button"
                        onClick={() => setBookingClosesAt('')}
                        className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-700"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </form>
        )}
      </div>
      )}


      {editingBatchId && canManageBatches && (
        <form
          ref={editFormRef}
          onSubmit={handleSaveBatchEdit}
          className="studio-card scroll-mt-24 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-gutter-md gap-y-gutter-sm items-start"
        >
          <StudioFormHeader eyebrow="Batches & capacity" title="Edit batch" />
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-admin-gray-500">Price (INR)</span>
            <input
              type="number"
              min={0}
              value={editPriceInr}
              onChange={(e) => setEditPriceInr(e.target.value)}
              className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-2 font-mono text-mono-sm"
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
              className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-2 font-mono text-mono-sm"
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
              className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-2 font-mono text-mono-sm"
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
              className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-2 font-body text-body-sm"
            />
          </div>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-admin-gray-500">Total Seats</span>
            <input
              type="number"
              min={1}
              value={editTotalSeats}
              onChange={(e) => setEditTotalSeats(e.target.value)}
              className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-2 font-mono text-mono-sm"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-admin-gray-500">Seats held back</span>
            <input
              type="number"
              min={0}
              max={500}
              inputMode="numeric"
              value={editBlockedSeats}
              onChange={(e) => setEditBlockedSeats(e.target.value)}
              className="min-h-[44px] md:min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-2 font-mono text-base md:text-mono-sm"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-admin-gray-500">Held back note (staff only)</span>
            <input
              type="text"
              maxLength={160}
              value={editBlockedSeatsNote}
              onChange={(e) => setEditBlockedSeatsNote(e.target.value)}
              placeholder="Optional reason"
              className="min-h-[44px] md:min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-2 font-body text-base md:text-body-sm"
            />
          </label>
          <div className="flex flex-col gap-1 sm:col-span-2 lg:col-span-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="edit-batch-closes" className="font-label text-label-sm text-admin-gray-500">
                Online booking closes (IST)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="edit-batch-closes"
                  type="datetime-local"
                  value={editBookingClosesAt}
                  onChange={(e) => setEditBookingClosesAt(e.target.value)}
                  className="min-h-[44px] md:min-h-[40px] min-w-0 flex-1 rounded-md border border-admin-gray-200 bg-white px-2 font-mono text-base md:text-mono-sm"
                />
                {editBookingClosesAt && (
                  <button
                    type="button"
                    onClick={() => setEditBookingClosesAt('')}
                    className="min-h-[44px] md:min-h-[40px] rounded-md border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-700"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          </div>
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
              className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-2 font-mono text-mono-sm"
            >
              {BATCH_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>
          <p className="sm:col-span-2 lg:col-span-3 font-body text-body-sm text-admin-gray-500">
            Leave was price, advance or vibe badges blank to clear them.
          </p>
          <div className="col-span-full studio-actions">
            <button
              type="submit"
              disabled={isBusy}
              className="min-h-[44px] px-6 rounded-xl bg-admin-green-700 text-white font-label text-label-lg"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setEditingBatchId(null)}
              className="min-h-[40px] px-3 rounded-md border border-admin-gray-200 font-label text-label-md"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {ledgerBatch && (
        <AdminBatchLedgerDrawer
          getToken={getToken}
          batchId={ledgerBatch.id}
          title={`${tripTitleMap.get(ledgerBatch.tripId) ?? ledgerBatch.tripId} · ${ledgerBatch.batchCode}`}
          onClose={() => setLedgerBatch(null)}
          canManageMargins={canManageOverheads}
          canEditLedger={canManageExpenses}
        />
      )}
      {repeatSourceBatch && (
        <RepeatBatchDialog
          sourceBatch={repeatSourceBatch}
          tripTitle={tripTitleMap.get(repeatSourceBatch.tripId) ?? repeatSourceBatch.tripId}
          getToken={getToken}
          onClose={() => setRepeatSourceBatch(null)}
          onCreated={(created) => {
            onBatchesChange([...batches, ...created]);
            setStatusMessage(
              `Created ${created.length} repeated batch${created.length === 1 ? '' : 'es'}.`,
            );
          }}
        />
      )}
    </section>
  );
}
