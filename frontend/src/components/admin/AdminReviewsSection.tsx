import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createAdminReview,
  deleteAdminReview,
  fetchAdminReviews,
  updateAdminReview,
} from '../../services/adminCmsApi';
import type { AdminReview, AdminReviewCreateInput } from '../../types/admin';
import {
  REVIEW_FILTERS,
  isPendingApproval,
  matchesReviewFilter,
  type ReviewFilter,
} from '../../utils/reviewModeration';

interface AdminReviewsSectionProps {
  getToken: () => Promise<string | null>;
}

interface ReviewDraft {
  editingId: string | null;
  authorName: string;
  tripTitle: string;
  rating: string;
  comment: string;
  isVerified: boolean;
  isActive: boolean;
  sortOrder: string;
}

const EMPTY_DRAFT: ReviewDraft = {
  editingId: null,
  authorName: '',
  tripTitle: '',
  rating: '5',
  comment: '',
  isVerified: false,
  isActive: true,
  sortOrder: '0',
};

/** Mirrors `AdminReviewCreateRequest` limits. */
const MAX_COMMENT_LENGTH = 1000;

const INPUT_CLASS =
  'w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface';

function sortReviews(items: AdminReview[]): AdminReview[] {
  return [...items].sort(
    (a, b) => a.sortOrder - b.sortOrder || b.createdAt.localeCompare(a.createdAt),
  );
}

function validateDraft(draft: ReviewDraft): string | null {
  if (!draft.authorName.trim()) return 'Author name is required.';
  const rating = Number(draft.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return 'Rating must be a whole number from 1 to 5.';
  }
  if (!draft.comment.trim()) return 'Review text is required.';
  if (draft.comment.trim().length > MAX_COMMENT_LENGTH) {
    return `Review text must be at most ${MAX_COMMENT_LENGTH} characters.`;
  }
  const order = Number(draft.sortOrder);
  if (!Number.isInteger(order) || order < 0) {
    return 'Sort order must be a whole number of 0 or more.';
  }
  return null;
}

/**
 * Content-managed traveller reviews for the homepage
 * (`/api/admin/reviews`, Content Manager and Super Admin only).
 */
export function AdminReviewsSection({ getToken }: AdminReviewsSectionProps) {
  const [items, setItems] = useState<AdminReview[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [draft, setDraft] = useState<ReviewDraft>(EMPTY_DRAFT);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ReviewFilter>('all');

  const pendingCount = items.filter(isPendingApproval).length;
  const visibleItems = items.filter((item) => matchesReviewFilter(item, filter));

  const loadItems = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      setItems(sortReviews(await fetchAdminReviews(token)));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load reviews.');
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

  const openCreateForm = () => {
    resetMessages();
    const nextOrder = items.length > 0 ? Math.max(...items.map((i) => i.sortOrder)) + 1 : 1;
    setDraft({ ...EMPTY_DRAFT, sortOrder: String(nextOrder) });
    setIsFormOpen(true);
  };

  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (isFormOpen) {
      formRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }
  }, [isFormOpen, draft.editingId]);

  const openEditForm = (item: AdminReview) => {
    resetMessages();
    setDraft({
      editingId: item.id,
      authorName: item.authorName,
      tripTitle: item.tripTitle,
      rating: String(item.rating),
      comment: item.comment,
      isVerified: item.isVerified,
      isActive: item.isActive,
      sortOrder: String(item.sortOrder),
    });
    setIsFormOpen(true);
  };

  const closeForm = () => {
    setIsFormOpen(false);
    setDraft(EMPTY_DRAFT);
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    resetMessages();
    const validationError = validateDraft(draft);
    if (validationError) {
      setError(validationError);
      return;
    }

    const payload: AdminReviewCreateInput = {
      authorName: draft.authorName.trim(),
      tripTitle: draft.tripTitle.trim(),
      rating: Number(draft.rating),
      comment: draft.comment.trim(),
      isVerified: draft.isVerified,
      isActive: draft.isActive,
      sortOrder: Number(draft.sortOrder),
    };

    setIsSaving(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');

      if (draft.editingId) {
        const updated = await updateAdminReview(token, draft.editingId, payload);
        setItems((prev) => sortReviews(prev.map((i) => (i.id === updated.id ? updated : i))));
        setStatusMessage('Review updated.');
      } else {
        const created = await createAdminReview(token, payload);
        setItems((prev) => sortReviews([...prev, created]));
        setStatusMessage('Review added.');
      }
      closeForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save review.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (item: AdminReview) => {
    resetMessages();
    setBusyId(item.id);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const updated = await updateAdminReview(token, item.id, { isActive: !item.isActive });
      setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      setStatusMessage(
        isPendingApproval(item) && updated.isActive
          ? `Approved the story from ${updated.authorName}.`
          : updated.isActive
            ? 'Review is now visible.'
            : 'Review is now hidden.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update review.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (item: AdminReview) => {
    resetMessages();
    setBusyId(item.id);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      await deleteAdminReview(token, item.id);
      setItems((prev) => prev.filter((i) => i.id !== item.id));
      setStatusMessage('Review deleted.');
      if (draft.editingId === item.id) closeForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete review.');
    } finally {
      setBusyId(null);
      setPendingDeleteId(null);
    }
  };

  return (
    <section
      aria-labelledby="reviews-admin-heading"
      className="p-3.5 sm:p-gutter-lg md:p-gutter-xl rounded-xl bg-surface-container-low border border-outline-variant flex flex-col gap-gutter-lg"
    >
      <div className="flex flex-wrap items-center justify-between gap-gutter-md border-b border-outline-variant pb-gutter-md">
        <div>
          <h2 id="reviews-admin-heading" className="font-headline text-headline-md text-on-surface">
            Traveller Reviews
          </h2>
          <p className="font-body text-body-md text-on-surface-variant">
            Reviews shown on the homepage, in sort order. Only publish genuine feedback, and
            mark a review verified only when the author travelled with you. Stories sent through
            the site wait here as Pending Approval until you publish or delete them.
          </p>
        </div>
        {!isFormOpen && (
          <button
            type="button"
            onClick={openCreateForm}
            className="min-h-[44px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-md hover:bg-secondary transition-colors"
          >
            Add Review
          </button>
        )}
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

      {isFormOpen && (
        <form
          ref={formRef}
          onSubmit={handleSave}
          noValidate
          aria-label={draft.editingId ? 'Edit review' : 'Add review'}
          className="scroll-mt-24 p-gutter-md rounded-lg bg-surface border border-outline-variant flex flex-col gap-gutter-md"
        >
          <h3 className="font-label text-label-lg text-on-surface">
            {draft.editingId ? 'Edit Review' : 'Add Review'}
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Author Name</span>
              <input
                type="text"
                maxLength={120}
                value={draft.authorName}
                onChange={(e) => setDraft((p) => ({ ...p, authorName: e.target.value }))}
                className={INPUT_CLASS}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                Trip (optional)
              </span>
              <input
                type="text"
                maxLength={200}
                value={draft.tripTitle}
                onChange={(e) => setDraft((p) => ({ ...p, tripTitle: e.target.value }))}
                className={INPUT_CLASS}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Rating</span>
              <select
                value={draft.rating}
                onChange={(e) => setDraft((p) => ({ ...p, rating: e.target.value }))}
                className={INPUT_CLASS}
              >
                {[5, 4, 3, 2, 1].map((value) => (
                  <option key={value} value={String(value)}>
                    {value} / 5
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Sort Order</span>
              <input
                type="number"
                min={0}
                step={1}
                value={draft.sortOrder}
                onChange={(e) => setDraft((p) => ({ ...p, sortOrder: e.target.value }))}
                className={INPUT_CLASS}
              />
            </label>
            <label className="flex flex-col gap-1 md:col-span-2">
              <span className="font-label text-label-sm text-on-surface-variant">
                Review Text ({draft.comment.trim().length}/{MAX_COMMENT_LENGTH})
              </span>
              <textarea
                rows={4}
                value={draft.comment}
                onChange={(e) => setDraft((p) => ({ ...p, comment: e.target.value }))}
                className={`${INPUT_CLASS} py-gutter-sm`}
              />
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer min-h-[44px]">
              <input
                type="checkbox"
                checked={draft.isVerified}
                onChange={(e) => setDraft((p) => ({ ...p, isVerified: e.target.checked }))}
                className="w-4 h-4 accent-primary"
              />
              <span className="font-body text-body-md text-on-surface">Verified traveller</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer min-h-[44px]">
              <input
                type="checkbox"
                checked={draft.isActive}
                onChange={(e) => setDraft((p) => ({ ...p, isActive: e.target.checked }))}
                className="w-4 h-4 accent-primary"
              />
              <span className="font-body text-body-md text-on-surface">Visible on homepage</span>
            </label>
          </div>

          <div className="flex flex-wrap justify-end gap-gutter-sm">
            <button
              type="button"
              onClick={closeForm}
              className="min-h-[44px] px-gutter-lg rounded-md border border-outline bg-surface font-label text-label-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="min-h-[44px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-md hover:bg-secondary disabled:opacity-60 transition-colors"
            >
              {isSaving ? 'Saving...' : draft.editingId ? 'Save Review' : 'Add Review'}
            </button>
          </div>
        </form>
      )}

      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="Loading reviews"
          className="h-40 rounded-lg bg-surface border border-outline-variant animate-pulse"
        />
      ) : loadError ? (
        <div
          role="alert"
          className="p-gutter-md rounded-lg border border-error/40 bg-error-container/40 flex items-center justify-between gap-gutter-md"
        >
          <span className="font-body text-body-md text-error">{loadError}</span>
          <button
            type="button"
            onClick={() => void loadItems()}
            className="px-gutter-md py-1 rounded-md bg-primary text-on-primary font-label text-label-sm"
          >
            Retry
          </button>
        </div>
      ) : items.length === 0 ? (
        <p className="font-body text-body-md text-on-surface-variant">
          No reviews yet. Add one here, or approve stories travellers share from the homepage.
        </p>
      ) : (
        <>
        <div role="group" aria-label="Filter reviews" className="flex flex-wrap gap-gutter-xs">
          {REVIEW_FILTERS.map((option) => (
            <button
              key={option.key}
              type="button"
              aria-pressed={filter === option.key}
              onClick={() => setFilter(option.key)}
              className={`min-h-[40px] px-gutter-md rounded-full border font-label text-label-sm ${
                filter === option.key
                  ? 'border-primary bg-primary text-on-primary'
                  : 'border-outline-variant bg-surface text-on-surface'
              }`}
            >
              {option.label}
              {option.key === 'pending' && pendingCount > 0 ? ` (${pendingCount})` : ''}
            </button>
          ))}
        </div>
        {visibleItems.length === 0 ? (
          <p className="font-body text-body-md text-on-surface-variant">
            No reviews match this filter.
          </p>
        ) : (
        <ul className="flex flex-col gap-gutter-sm" aria-label="Reviews">
          {visibleItems.map((item) => {
            const isBusy = busyId === item.id;
            const isPending = isPendingApproval(item);
            return (
              <li
                key={item.id}
                className="p-gutter-md rounded-lg bg-surface border border-outline-variant flex flex-wrap items-center gap-gutter-md"
              >
                <div
                  className={`flex-1 min-w-[12rem] flex flex-col gap-0.5 ${
                    item.isActive ? '' : 'opacity-60'
                  }`}
                >
                  <span className="font-label text-label-md text-on-surface">
                    {item.authorName}
                    {item.isVerified && (
                      <span className="ml-gutter-xs font-mono text-mono-sm text-success">
                        Verified
                      </span>
                    )}
                    {isPending && (
                      <span className="ml-gutter-xs px-2 py-0.5 rounded-full bg-secondary-container text-on-secondary-container font-mono text-mono-sm">
                        Pending Approval
                      </span>
                    )}
                  </span>
                  {item.contactEmail && (
                    <span className="font-mono text-mono-sm text-on-surface-variant">
                      Submitted by {item.contactEmail}
                    </span>
                  )}
                  <span className="font-mono text-mono-sm text-on-surface-variant">
                    {item.rating}/5 • Order {item.sortOrder}
                    {item.tripTitle ? ` • ${item.tripTitle}` : ''}
                  </span>
                  <span className="font-body text-body-sm text-on-surface-variant line-clamp-2">
                    {item.comment}
                  </span>
                </div>
                {isPending ? (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleToggleActive(item)}
                    aria-label={`Approve and publish story by ${item.authorName}`}
                    className="min-h-[40px] px-gutter-md rounded-md bg-primary text-on-primary font-label text-label-sm disabled:opacity-60"
                  >
                    Approve
                  </button>
                ) : (
                <button
                  type="button"
                  role="switch"
                  aria-checked={item.isActive}
                  aria-label={`Show review by ${item.authorName} on homepage`}
                  disabled={isBusy}
                  onClick={() => void handleToggleActive(item)}
                  className={
                    item.isActive
                      ? 'px-gutter-md py-1 rounded-full bg-primary text-on-primary font-mono text-mono-sm disabled:opacity-60'
                      : 'px-gutter-md py-1 rounded-full bg-surface-container text-on-surface-variant font-mono text-mono-sm disabled:opacity-60'
                  }
                >
                  {item.isActive ? 'Visible' : 'Hidden'}
                </button>
                )}
                <div className="flex gap-gutter-xs">
                  <button
                    type="button"
                    onClick={() => openEditForm(item)}
                    disabled={isBusy}
                    aria-label={`Edit review by ${item.authorName}`}
                    className="min-h-[40px] px-gutter-md rounded-md border border-outline font-label text-label-sm disabled:opacity-60"
                  >
                    Edit
                  </button>
                  {pendingDeleteId === item.id ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleDelete(item)}
                        disabled={isBusy}
                        aria-label={`Confirm delete review by ${item.authorName}`}
                        className="min-h-[40px] px-gutter-md rounded-md bg-error text-on-error font-label text-label-sm disabled:opacity-60"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDeleteId(null)}
                        disabled={isBusy}
                        className="min-h-[40px] px-gutter-md rounded-md border border-outline font-label text-label-sm"
                      >
                        Keep
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setPendingDeleteId(item.id)}
                      disabled={isBusy}
                      aria-label={`Delete review by ${item.authorName}`}
                      className="min-h-[40px] px-gutter-md rounded-md border border-error/60 text-error font-label text-label-sm disabled:opacity-60"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        )}
        </>
      )}
    </section>
  );
}
