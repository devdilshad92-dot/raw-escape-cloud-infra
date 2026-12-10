import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createAdminFaq,
  deleteAdminFaq,
  fetchAdminFaqs,
  updateAdminFaq,
} from '../../services/adminCmsApi';
import type { AdminFaq, AdminFaqCreateInput } from '../../types/admin';
import { sortFaqs, validateFaqDraft, type FaqDraft } from '../../utils/faqDraft';

interface AdminFaqsSectionProps {
  getToken: () => Promise<string | null>;
}

const EMPTY_DRAFT: FaqDraft = {
  editingId: null,
  question: '',
  answer: '',
  category: 'General',
  isActive: true,
  sortOrder: '0',
};

const INPUT_CLASS =
  'w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface';

/**
 * Content-managed FAQs shown on the homepage and trek pages
 * (`/api/admin/faqs`, Content Manager and Super Admin only).
 */
export function AdminFaqsSection({ getToken }: AdminFaqsSectionProps) {
  const [items, setItems] = useState<AdminFaq[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [draft, setDraft] = useState<FaqDraft>(EMPTY_DRAFT);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadItems = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      setItems(sortFaqs(await fetchAdminFaqs(token)));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load FAQs.');
    } finally {
      setIsLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const categories = [...new Set(items.map((i) => i.category))].sort();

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

  const openEditForm = (item: AdminFaq) => {
    resetMessages();
    setDraft({
      editingId: item.id,
      question: item.question,
      answer: item.answer,
      category: item.category,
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
    const validationError = validateFaqDraft(draft);
    if (validationError) {
      setError(validationError);
      return;
    }

    const payload: AdminFaqCreateInput = {
      question: draft.question.trim(),
      answer: draft.answer.trim(),
      category: draft.category.trim(),
      isActive: draft.isActive,
      sortOrder: Number(draft.sortOrder),
    };

    setIsSaving(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      if (draft.editingId) {
        const updated = await updateAdminFaq(token, draft.editingId, payload);
        setItems((prev) => sortFaqs(prev.map((i) => (i.id === updated.id ? updated : i))));
        setStatusMessage('FAQ updated.');
      } else {
        const created = await createAdminFaq(token, payload);
        setItems((prev) => sortFaqs([...prev, created]));
        setStatusMessage('FAQ added.');
      }
      closeForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save FAQ.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (item: AdminFaq) => {
    resetMessages();
    setBusyId(item.id);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const updated = await updateAdminFaq(token, item.id, { isActive: !item.isActive });
      setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      setStatusMessage(updated.isActive ? 'FAQ is now visible.' : 'FAQ is now hidden.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update FAQ.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (item: AdminFaq) => {
    resetMessages();
    setBusyId(item.id);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      await deleteAdminFaq(token, item.id);
      setItems((prev) => prev.filter((i) => i.id !== item.id));
      setStatusMessage('FAQ deleted.');
      if (draft.editingId === item.id) closeForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete FAQ.');
    } finally {
      setBusyId(null);
      setPendingDeleteId(null);
    }
  };

  return (
    <section
      aria-labelledby="faqs-admin-heading"
      className="p-3.5 sm:p-gutter-lg md:p-gutter-xl rounded-xl bg-surface-container-low border border-outline-variant flex flex-col gap-gutter-lg"
    >
      <div className="flex flex-wrap items-center justify-between gap-gutter-md border-b border-outline-variant pb-gutter-md">
        <div>
          <h2 id="faqs-admin-heading" className="font-headline text-headline-md text-on-surface">
            FAQs
          </h2>
          <p className="font-body text-body-md text-on-surface-variant">
            Questions shown on the homepage and every trek page, grouped by category and in sort
            order.
          </p>
        </div>
        {!isFormOpen && (
          <button
            type="button"
            onClick={openCreateForm}
            className="min-h-[44px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-md hover:bg-secondary transition-colors"
          >
            Add FAQ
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
          aria-label={draft.editingId ? 'Edit FAQ' : 'Add FAQ'}
          className="scroll-mt-24 p-gutter-md rounded-lg bg-surface border border-outline-variant flex flex-col gap-gutter-md"
        >
          <h3 className="font-label text-label-lg text-on-surface">
            {draft.editingId ? 'Edit FAQ' : 'Add FAQ'}
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
            <label className="flex flex-col gap-1 md:col-span-2">
              <span className="font-label text-label-sm text-on-surface-variant">Question</span>
              <input
                type="text"
                maxLength={300}
                value={draft.question}
                onChange={(e) => setDraft((p) => ({ ...p, question: e.target.value }))}
                className={INPUT_CLASS}
              />
            </label>
            <label className="flex flex-col gap-1 md:col-span-2">
              <span className="font-label text-label-sm text-on-surface-variant">Answer</span>
              <textarea
                rows={4}
                value={draft.answer}
                onChange={(e) => setDraft((p) => ({ ...p, answer: e.target.value }))}
                className={`${INPUT_CLASS} py-gutter-sm`}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Category</span>
              <input
                type="text"
                maxLength={60}
                list="faq-categories"
                value={draft.category}
                onChange={(e) => setDraft((p) => ({ ...p, category: e.target.value }))}
                className={INPUT_CLASS}
              />
              <datalist id="faq-categories">
                {categories.map((category) => (
                  <option key={category} value={category} />
                ))}
              </datalist>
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
            <label className="inline-flex items-center gap-2 cursor-pointer min-h-[44px]">
              <input
                type="checkbox"
                checked={draft.isActive}
                onChange={(e) => setDraft((p) => ({ ...p, isActive: e.target.checked }))}
                className="w-4 h-4 accent-primary"
              />
              <span className="font-body text-body-md text-on-surface">Visible on the site</span>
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
              {isSaving ? 'Saving...' : draft.editingId ? 'Save FAQ' : 'Add FAQ'}
            </button>
          </div>
        </form>
      )}

      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="Loading FAQs"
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
          No FAQs yet. The FAQ sections stay hidden until you add one.
        </p>
      ) : (
        <ul className="flex flex-col gap-gutter-sm" aria-label="FAQs">
          {items.map((item) => {
            const isBusy = busyId === item.id;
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
                  <span className="font-label text-label-md text-on-surface">{item.question}</span>
                  <span className="font-mono text-mono-sm text-on-surface-variant">
                    {item.category} • Order {item.sortOrder}
                  </span>
                  <span className="font-body text-body-sm text-on-surface-variant line-clamp-2">
                    {item.answer}
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={item.isActive}
                  aria-label={`Show FAQ "${item.question}" on the site`}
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
                <div className="flex gap-gutter-xs">
                  <button
                    type="button"
                    onClick={() => openEditForm(item)}
                    disabled={isBusy}
                    aria-label={`Edit FAQ "${item.question}"`}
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
                        aria-label={`Confirm delete FAQ "${item.question}"`}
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
                      aria-label={`Delete FAQ "${item.question}"`}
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
    </section>
  );
}
