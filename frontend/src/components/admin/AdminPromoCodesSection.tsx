import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  createAdminPromoCode,
  deleteAdminPromoCode,
  fetchAdminPromoCodes,
  updateAdminPromoCode,
} from '../../services/adminCmsApi';
import type { AdminPromoCode, AdminPromoCodeUpdateInput, AdminTrip } from '../../types/admin';
import {
  EMPTY_PROMO_DRAFT,
  type PromoDraft,
  buildPromoPayload,
  describePromoDiscount,
  draftFromPromo,
} from '../../utils/promoCodeForm';
import { DEFAULT_PAGE_SIZE, paginateItems, TablePagination } from './TablePagination';
import { StudioFormHeader } from './AdminFormPrimitives';

interface AdminPromoCodesSectionProps {
  getToken: () => Promise<string | null>;
  /** Trips for scoping codes. Empty when the role cannot list trips; scoping is then kept as-is. */
  trips: AdminTrip[];
}

const INPUT_CLASS =
  'w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface';
const LABEL_CLASS = 'flex flex-col gap-1 font-label text-label-sm text-on-surface-variant';

const dateFormatter = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function validityLabel(promo: AdminPromoCode): string {
  const start = promo.startsAt ? dateFormatter.format(new Date(promo.startsAt)) : null;
  const end = promo.endsAt ? dateFormatter.format(new Date(promo.endsAt)) : null;
  if (start && end) return `${start} – ${end}`;
  if (start) return `From ${start}`;
  if (end) return `Until ${end}`;
  return 'Always';
}

function statusLabel(promo: AdminPromoCode, now: number): string {
  if (!promo.isActive) return 'Paused';
  if (promo.endsAt && new Date(promo.endsAt).getTime() <= now) return 'Ended';
  if (promo.startsAt && new Date(promo.startsAt).getTime() > now) return 'Scheduled';
  if (promo.maxUses !== null && promo.uses >= promo.maxUses) return 'Used up';
  return 'Live';
}

/**
 * Promo code manager (`/api/admin/promo-codes`, Operations, Finance, and Super Admin).
 */
export function AdminPromoCodesSection({ getToken, trips }: AdminPromoCodesSectionProps) {
  const headingId = useId();
  const [items, setItems] = useState<AdminPromoCode[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<PromoDraft>(EMPTY_PROMO_DRAFT);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  const tripTitles = new Map(trips.map((t) => [t.id, t.title]));

  const loadItems = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      setItems(await fetchAdminPromoCodes(token));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load promo codes.');
    } finally {
      setIsLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const resetMessages = () => {
    setError(null);
    setStatusMessage(null);
  };

  const update = <K extends keyof PromoDraft>(key: K, value: PromoDraft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const openCreate = () => {
    resetMessages();
    setDraft(EMPTY_PROMO_DRAFT);
    setIsFormOpen(true);
  };

  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (isFormOpen) {
      formRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }
  }, [isFormOpen, draft.editingId]);

  const openEdit = (promo: AdminPromoCode) => {
    resetMessages();
    setDraft(draftFromPromo(promo));
    setIsFormOpen(true);
  };

  const closeForm = () => {
    setIsFormOpen(false);
    setDraft(EMPTY_PROMO_DRAFT);
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    resetMessages();
    const result = buildPromoPayload(draft);
    if (!result.ok) {
      setError(result.error);
      return;
    }

    setIsSaving(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      if (draft.editingId) {
        const { tripIds, ...rest } = result.payload;
        const patch: AdminPromoCodeUpdateInput = { ...rest };
        // The code itself is immutable once created.
        delete (patch as { code?: string }).code;
        // Without a trip list the scope cannot be edited here, so leave it unchanged.
        if (trips.length > 0) patch.tripIds = tripIds;
        const updated = await updateAdminPromoCode(token, draft.editingId, patch);
        setItems((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        setStatusMessage(`Saved ${updated.code}.`);
      } else {
        const created = await createAdminPromoCode(token, result.payload);
        setItems((prev) => [created, ...prev]);
        setStatusMessage(`Created ${created.code}.`);
      }
      closeForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save promo code.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (promo: AdminPromoCode) => {
    resetMessages();
    setBusyId(promo.id);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const updated = await updateAdminPromoCode(token, promo.id, { isActive: !promo.isActive });
      setItems((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      setStatusMessage(updated.isActive ? `${updated.code} is active.` : `${updated.code} is paused.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update promo code.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (promo: AdminPromoCode) => {
    resetMessages();
    setBusyId(promo.id);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      await deleteAdminPromoCode(token, promo.id);
      setItems((prev) => prev.filter((p) => p.id !== promo.id));
      setStatusMessage(`Deleted ${promo.code}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete promo code.');
    } finally {
      setBusyId(null);
      setPendingDeleteId(null);
    }
  };

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-gutter-lg">
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <h2 id={headingId} className="font-headline text-headline-sm text-on-surface">
            Promo Codes
          </h2>
          <p className="font-body text-body-md text-on-surface-variant">
            Checkout discounts. Uses count live seat holds and confirmed bookings; expired holds
            free their use automatically.
          </p>
        </div>
        {!isFormOpen && (
          <button
            type="button"
            onClick={openCreate}
            className="min-h-[44px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg"
          >
            New Promo Code
          </button>
        )}
      </div>

      <div aria-live="polite">
        {statusMessage && (
          <p className="px-gutter-md py-gutter-sm rounded-md bg-primary-container text-on-primary-container font-body text-body-sm">
            {statusMessage}
          </p>
        )}
        {error && (
          <p
            role="alert"
            className="px-gutter-md py-gutter-sm rounded-md bg-error-container text-on-error-container font-body text-body-sm"
          >
            {error}
          </p>
        )}
      </div>

      {isFormOpen && (
        <form
          ref={formRef}
          aria-label={draft.editingId ? `Edit promo code ${draft.code}` : 'New promo code'}
          onSubmit={(e) => void handleSave(e)}
          className="scroll-mt-24 studio-card flex flex-col"
        >
          <StudioFormHeader
            eyebrow="Promo codes"
            title={draft.editingId ? `Edit ${draft.code}` : 'New promo code'}
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
            <label className={LABEL_CLASS}>
              Code
              <input
                type="text"
                required
                value={draft.code}
                disabled={Boolean(draft.editingId)}
                maxLength={32}
                onChange={(e) => update('code', e.target.value.toUpperCase())}
                className={`${INPUT_CLASS} font-mono uppercase`}
              />
            </label>
            <label className={LABEL_CLASS}>
              Internal note (not shown to customers)
              <input
                type="text"
                value={draft.description}
                maxLength={200}
                onChange={(e) => update('description', e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
            <label className={LABEL_CLASS}>
              Discount type
              <select
                value={draft.discountType}
                onChange={(e) => update('discountType', e.target.value as PromoDraft['discountType'])}
                className={INPUT_CLASS}
              >
                <option value="PERCENT">Percentage</option>
                <option value="FLAT">Flat amount (₹)</option>
              </select>
            </label>
            <label className={LABEL_CLASS}>
              {draft.discountType === 'PERCENT' ? 'Discount (%)' : 'Discount (₹)'}
              <input
                type="number"
                required
                min={1}
                inputMode="numeric"
                value={draft.discountValue}
                onChange={(e) => update('discountValue', e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
            {draft.discountType === 'PERCENT' && (
              <label className={LABEL_CLASS}>
                Maximum discount (₹, optional)
                <input
                  type="number"
                  min={1}
                  inputMode="numeric"
                  value={draft.maxDiscountInr}
                  onChange={(e) => update('maxDiscountInr', e.target.value)}
                  className={INPUT_CLASS}
                />
              </label>
            )}
            <label className={LABEL_CLASS}>
              Minimum travellers
              <input
                type="number"
                min={1}
                max={20}
                inputMode="numeric"
                value={draft.minSeats}
                onChange={(e) => update('minSeats', e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
            <label className={LABEL_CLASS}>
              Minimum booking amount (₹, optional)
              <input
                type="number"
                min={0}
                inputMode="numeric"
                value={draft.minSubtotalInr}
                onChange={(e) => update('minSubtotalInr', e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
            <label className={LABEL_CLASS}>
              Starts (optional)
              <input
                type="datetime-local"
                value={draft.startsAt}
                onChange={(e) => update('startsAt', e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
            <label className={LABEL_CLASS}>
              Ends (optional)
              <input
                type="datetime-local"
                value={draft.endsAt}
                onChange={(e) => update('endsAt', e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
            <label className={LABEL_CLASS}>
              Total uses (optional)
              <input
                type="number"
                min={1}
                inputMode="numeric"
                value={draft.maxUses}
                onChange={(e) => update('maxUses', e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
            <label className={LABEL_CLASS}>
              Uses per email (optional)
              <input
                type="number"
                min={1}
                inputMode="numeric"
                value={draft.maxUsesPerEmail}
                onChange={(e) => update('maxUsesPerEmail', e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
          </div>

          <fieldset className="flex flex-col gap-gutter-xs">
            <legend className="font-label text-label-md text-on-surface">Valid for trips</legend>
            {trips.length === 0 ? (
              <p className="font-body text-body-sm text-on-surface-variant">
                {draft.tripIds.length > 0
                  ? `Limited to ${draft.tripIds.length} trip(s). Trip limits are managed by operations.`
                  : 'All trips.'}
              </p>
            ) : (
              <>
                <p className="font-body text-body-sm text-on-surface-variant">
                  Leave all unticked to allow every trip.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-xs">
                  {trips.map((trip) => (
                    <label key={trip.id} className="flex items-center gap-gutter-sm font-body text-body-md">
                      <input
                        type="checkbox"
                        checked={draft.tripIds.includes(trip.id)}
                        onChange={(e) =>
                          update(
                            'tripIds',
                            e.target.checked
                              ? [...draft.tripIds, trip.id]
                              : draft.tripIds.filter((id) => id !== trip.id),
                          )
                        }
                      />
                      {trip.title}
                    </label>
                  ))}
                </div>
              </>
            )}
          </fieldset>

          <label className="inline-flex items-center gap-gutter-sm font-label text-label-md">
            <input
              type="checkbox"
              checked={draft.isActive}
              onChange={(e) => update('isActive', e.target.checked)}
            />
            Active
          </label>

          <div className="studio-actions">
            <button
              type="button"
              onClick={closeForm}
              className="min-h-[44px] px-gutter-lg rounded-md border border-outline-variant font-label text-label-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="min-h-[44px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg disabled:opacity-60"
            >
              {isSaving ? 'Saving…' : draft.editingId ? 'Save Changes' : 'Create Code'}
            </button>
          </div>
        </form>
      )}

      {isLoading ? (
        <p className="font-body text-body-md text-on-surface-variant">Loading promo codes…</p>
      ) : loadError ? (
        <div role="alert" className="flex flex-col gap-gutter-sm">
          <p className="font-body text-body-md text-error">{loadError}</p>
          <button
            type="button"
            onClick={() => void loadItems()}
            className="self-start min-h-[40px] px-gutter-md rounded-md border border-outline-variant font-label text-label-md"
          >
            Retry
          </button>
        </div>
      ) : items.length === 0 ? (
        <p className="font-body text-body-md text-on-surface-variant">
          No promo codes yet. Use New Promo Code to create one.
        </p>
      ) : (
        <>
        <div className="overflow-x-auto rounded-md border border-outline-variant bg-surface">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-outline-variant bg-surface-container-low font-label text-label-sm text-on-surface-variant">
                <th className="px-gutter-md py-gutter-sm">Code</th>
                <th className="px-gutter-md py-gutter-sm">Discount</th>
                <th className="px-gutter-md py-gutter-sm">Conditions</th>
                <th className="px-gutter-md py-gutter-sm">Validity</th>
                <th className="px-gutter-md py-gutter-sm">Uses</th>
                <th className="px-gutter-md py-gutter-sm">Status</th>
                <th className="px-gutter-md py-gutter-sm text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant font-body text-body-sm">
              {paginateItems(items, currentPage, pageSize).map((promo) => {
                const conditions = [
                  promo.minSeats > 1 ? `${promo.minSeats}+ travellers` : null,
                  promo.minSubtotalInr
                    ? `₹${promo.minSubtotalInr.toLocaleString('en-IN')}+ booking`
                    : null,
                  promo.maxUsesPerEmail ? `${promo.maxUsesPerEmail} per email` : null,
                  promo.tripIds.length > 0
                    ? promo.tripIds.map((id) => tripTitles.get(id) ?? '1 trip').join(', ')
                    : 'All trips',
                ].filter(Boolean);
                return (
                  <tr key={promo.id}>
                    <td className="px-gutter-md py-gutter-sm">
                      <span className="font-mono text-label-lg text-on-surface">{promo.code}</span>
                      {promo.description && (
                        <span className="block text-on-surface-variant">{promo.description}</span>
                      )}
                    </td>
                    <td className="px-gutter-md py-gutter-sm">{describePromoDiscount(promo)}</td>
                    <td className="px-gutter-md py-gutter-sm text-on-surface-variant">
                      {conditions.join(' · ')}
                    </td>
                    <td className="px-gutter-md py-gutter-sm text-on-surface-variant">
                      {validityLabel(promo)}
                    </td>
                    <td className="px-gutter-md py-gutter-sm font-mono tabular-nums">
                      {promo.uses}
                      {promo.maxUses !== null ? ` / ${promo.maxUses}` : ''}
                    </td>
                    <td className="px-gutter-md py-gutter-sm font-mono">
                      {statusLabel(promo, now)}
                    </td>
                    <td className="px-gutter-md py-gutter-sm text-right">
                      <div className="inline-flex flex-wrap justify-end gap-gutter-xs">
                        <button
                          type="button"
                          onClick={() => openEdit(promo)}
                          aria-label={`Edit ${promo.code}`}
                          className="px-gutter-sm py-1 rounded border border-outline-variant font-label text-label-sm"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={busyId === promo.id}
                          onClick={() => void handleToggleActive(promo)}
                          aria-label={`${promo.isActive ? 'Pause' : 'Activate'} ${promo.code}`}
                          className="px-gutter-sm py-1 rounded border border-outline-variant font-label text-label-sm"
                        >
                          {promo.isActive ? 'Pause' : 'Activate'}
                        </button>
                        {pendingDeleteId === promo.id ? (
                          <>
                            <button
                              type="button"
                              disabled={busyId === promo.id}
                              onClick={() => void handleDelete(promo)}
                              aria-label={`Confirm delete ${promo.code}`}
                              className="px-gutter-sm py-1 rounded bg-error text-on-error font-label text-label-sm"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingDeleteId(null)}
                              className="px-gutter-sm py-1 rounded border border-outline-variant font-label text-label-sm"
                            >
                              Keep
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setPendingDeleteId(promo.id)}
                            aria-label={`Delete ${promo.code}`}
                            className="px-gutter-sm py-1 rounded bg-error-container text-on-error-container font-label text-label-sm"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <TablePagination
          totalItems={items.length}
          currentPage={currentPage}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          onPageSizeChange={setPageSize}
        />
      </>
      )}
    </section>
  );
}
