import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createAdminSocialGalleryItem,
  deleteAdminSocialGalleryItem,
  fetchAdminSocialGalleryItems,
  updateAdminSocialGalleryItem,
} from '../../services/adminCmsApi';
import type {
  AdminSocialGalleryItem,
  AdminSocialGalleryItemCreateInput,
} from '../../types/admin';
import { CarouselImageUploader } from './CarouselImageUploader';
import { S3UploadField } from './S3UploadField';
import { StudioFormHeader } from './AdminFormPrimitives';

interface AdminSocialGallerySectionProps {
  getToken: () => Promise<string | null>;
}

interface PhotoDraft {
  editingId: string | null;
  imageUrl: string;
  imageAlt: string;
  caption: string;
  postUrl: string;
  displayOrder: string;
  isActive: boolean;
}

const EMPTY_DRAFT: PhotoDraft = {
  editingId: null,
  imageUrl: '',
  imageAlt: '',
  caption: '',
  postUrl: '',
  displayOrder: '0',
  isActive: true,
};

const HTTPS_URL = /^https:\/\/\S+$/;
// Same rule as the API: https, or a processed upload served from /media in local development.
const IMAGE_URL = /^(https:\/\/\S+|\/media\/[A-Za-z0-9/_.-]+)$/;

const INPUT_CLASS =
  'w-full min-h-[44px] rounded-md border border-admin-gray-200 bg-white px-gutter-md font-body text-body-md text-admin-gray-900';

function sortItems(items: AdminSocialGalleryItem[]): AdminSocialGalleryItem[] {
  return [...items].sort(
    (a, b) => a.displayOrder - b.displayOrder || a.createdAt.localeCompare(b.createdAt),
  );
}

function validateDraft(draft: PhotoDraft): string | null {
  if (!IMAGE_URL.test(draft.imageUrl.trim())) {
    return 'Upload a photo or enter an https:// image URL.';
  }
  if (!draft.imageAlt.trim()) {
    return 'Alt text is required so the photo is accessible.';
  }
  if (!HTTPS_URL.test(draft.postUrl.trim())) {
    return 'Post URL must start with https://.';
  }
  const order = Number(draft.displayOrder);
  if (!Number.isInteger(order) || order < 0) {
    return 'Sort order must be a whole number of 0 or more.';
  }
  return null;
}

/**
 * Content-managed photos for the homepage Instagram/social gallery
 * (`/api/admin/social-gallery`, Content Manager and Super Admin only).
 */
export function AdminSocialGallerySection({ getToken }: AdminSocialGallerySectionProps) {
  const [items, setItems] = useState<AdminSocialGalleryItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [draft, setDraft] = useState<PhotoDraft>(EMPTY_DRAFT);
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
      setItems(sortItems(await fetchAdminSocialGalleryItems(token)));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load gallery photos.');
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
    const nextOrder = items.length > 0 ? Math.max(...items.map((i) => i.displayOrder)) + 1 : 1;
    setDraft({ ...EMPTY_DRAFT, displayOrder: String(nextOrder) });
    setIsFormOpen(true);
  };

  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (isFormOpen) {
      formRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }
  }, [isFormOpen, draft.editingId]);

  const openEditForm = (item: AdminSocialGalleryItem) => {
    resetMessages();
    setDraft({
      editingId: item.id,
      imageUrl: item.imageUrl,
      imageAlt: item.imageAlt,
      caption: item.caption,
      postUrl: item.postUrl,
      displayOrder: String(item.displayOrder),
      isActive: item.isActive,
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

    const payload: AdminSocialGalleryItemCreateInput = {
      imageUrl: draft.imageUrl.trim(),
      imageAlt: draft.imageAlt.trim(),
      caption: draft.caption.trim(),
      postUrl: draft.postUrl.trim(),
      displayOrder: Number(draft.displayOrder),
      isActive: draft.isActive,
    };

    setIsSaving(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');

      if (draft.editingId) {
        const updated = await updateAdminSocialGalleryItem(token, draft.editingId, payload);
        setItems((prev) => sortItems(prev.map((i) => (i.id === updated.id ? updated : i))));
        setStatusMessage('Gallery photo updated.');
      } else {
        const created = await createAdminSocialGalleryItem(token, payload);
        setItems((prev) => sortItems([...prev, created]));
        setStatusMessage('Gallery photo added.');
      }
      closeForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save gallery photo.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (item: AdminSocialGalleryItem) => {
    resetMessages();
    setBusyId(item.id);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const updated = await updateAdminSocialGalleryItem(token, item.id, {
        isActive: !item.isActive,
      });
      setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      setStatusMessage(updated.isActive ? 'Photo is now visible.' : 'Photo is now hidden.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update gallery photo.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (item: AdminSocialGalleryItem) => {
    resetMessages();
    setBusyId(item.id);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      await deleteAdminSocialGalleryItem(token, item.id);
      setItems((prev) => prev.filter((i) => i.id !== item.id));
      setStatusMessage('Gallery photo deleted.');
      if (draft.editingId === item.id) closeForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete gallery photo.');
    } finally {
      setBusyId(null);
      setPendingDeleteId(null);
    }
  };

  return (
    <section
      aria-labelledby="social-gallery-heading"
      className="bg-white border border-admin-gray-200/80 rounded-2xl p-6 sm:p-8 shadow-sm flex flex-col gap-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-gutter-md border-b border-admin-gray-200 pb-gutter-md">
        <div>
          <h2 id="social-gallery-heading" className="font-headline text-headline-md text-admin-gray-900">
            Social Gallery Photos
          </h2>
          <p className="font-body text-body-md text-admin-gray-500">
            Photos shown in the homepage gallery, in sort order. Hidden photos stay saved but are
            not shown publicly.
          </p>
        </div>
        {!isFormOpen && (
          <button
            type="button"
            onClick={openCreateForm}
            className="min-h-[44px] px-gutter-lg rounded-md bg-admin-green-700 text-white font-label text-label-md hover:bg-admin-green-800 transition-colors"
          >
            Add Photo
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
          aria-label={draft.editingId ? 'Edit gallery photo' : 'Add gallery photo'}
          className="scroll-mt-24 border-t border-admin-gray-200/60 pt-6 flex flex-col space-y-6"
        >
          <StudioFormHeader eyebrow="Social gallery" title={<>
            {draft.editingId ? 'Edit Photo' : 'Add Photo'}
          </>} />

          <S3UploadField
            category="social_moment"
            label="Upload Gallery Photo to S3"
            getToken={getToken}
            onUploaded={(res) => {
              if (res.publicUrl) {
                setDraft((prev) => ({ ...prev, imageUrl: res.publicUrl ?? prev.imageUrl }));
              }
            }}
          />

          <CarouselImageUploader
            label="Upload & optimise photo"
            getToken={getToken}
            onUploaded={(image) => setDraft((prev) => ({ ...prev, imageUrl: image.url }))}
          />

          {IMAGE_URL.test(draft.imageUrl.trim()) && (
            <img
              src={draft.imageUrl.trim()}
              alt={draft.imageAlt.trim() || 'Selected gallery photo preview'}
              className="w-32 h-32 object-cover rounded-md border border-admin-gray-200"
            />
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-admin-gray-500">Image URL</span>
              <input
                type="url"
                required
                value={draft.imageUrl}
                onChange={(e) => setDraft((p) => ({ ...p, imageUrl: e.target.value }))}
                className={`${INPUT_CLASS} font-mono text-mono-sm`}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-admin-gray-500">Alt Text</span>
              <input
                type="text"
                required
                maxLength={300}
                value={draft.imageAlt}
                onChange={(e) => setDraft((p) => ({ ...p, imageAlt: e.target.value }))}
                className={INPUT_CLASS}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-admin-gray-500">Caption</span>
              <input
                type="text"
                maxLength={300}
                value={draft.caption}
                onChange={(e) => setDraft((p) => ({ ...p, caption: e.target.value }))}
                className={INPUT_CLASS}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-admin-gray-500">
                Instagram Post URL
              </span>
              <input
                type="url"
                required
                value={draft.postUrl}
                onChange={(e) => setDraft((p) => ({ ...p, postUrl: e.target.value }))}
                className={`${INPUT_CLASS} font-mono text-mono-sm`}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-admin-gray-500">Sort Order</span>
              <input
                type="number"
                min={0}
                step={1}
                value={draft.displayOrder}
                onChange={(e) => setDraft((p) => ({ ...p, displayOrder: e.target.value }))}
                className={INPUT_CLASS}
              />
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer self-end min-h-[44px]">
              <input
                type="checkbox"
                checked={draft.isActive}
                onChange={(e) => setDraft((p) => ({ ...p, isActive: e.target.checked }))}
                className="w-4 h-4 accent-primary"
              />
              <span className="font-body text-body-md text-admin-gray-900">Visible on homepage</span>
            </label>
          </div>

          <div className="studio-actions">
            <button
              type="button"
              onClick={closeForm}
              className="min-h-[44px] px-gutter-lg rounded-md border border-admin-gray-300 bg-white font-label text-label-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="min-h-[44px] px-gutter-lg rounded-md bg-admin-green-700 text-white font-label text-label-md hover:bg-admin-green-800 disabled:opacity-60 transition-colors"
            >
              {isSaving ? 'Saving...' : draft.editingId ? 'Save Photo' : 'Add Photo'}
            </button>
          </div>
        </form>
      )}

      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="Loading gallery photos"
          className="h-40 rounded-lg bg-white border border-admin-gray-200 animate-pulse"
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
            className="px-gutter-md py-1 rounded-md bg-admin-green-700 text-white font-label text-label-sm"
          >
            Retry
          </button>
        </div>
      ) : items.length === 0 ? (
        <p className="font-body text-body-md text-admin-gray-500">
          No gallery photos yet. Add one to show it on the homepage.
        </p>
      ) : (
        <ul className="flex flex-col gap-gutter-sm" aria-label="Gallery photos">
          {items.map((item) => {
            const isBusy = busyId === item.id;
            const label = item.caption || item.imageAlt;
            return (
              <li
                key={item.id}
                className="p-gutter-sm rounded-lg bg-white border border-admin-gray-200 flex flex-wrap items-center gap-gutter-md"
              >
                <img
                  src={item.imageUrl}
                  alt={item.imageAlt}
                  loading="lazy"
                  className={`w-16 h-16 object-cover rounded-md border border-admin-gray-200 ${
                    item.isActive ? '' : 'opacity-50'
                  }`}
                />
                <div className="flex-1 min-w-[10rem] flex flex-col">
                  <span className="font-label text-label-md text-admin-gray-900">
                    {item.caption || 'Untitled photo'}
                  </span>
                  <span className="font-mono text-mono-sm text-admin-gray-500">
                    Order {item.displayOrder}
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={item.isActive}
                  aria-label={`Show "${label}" on homepage`}
                  disabled={isBusy}
                  onClick={() => void handleToggleActive(item)}
                  className={
                    item.isActive
                      ? 'min-h-[44px] md:min-h-0 px-gutter-md py-1 rounded-full bg-admin-green-700 text-white font-mono text-mono-sm disabled:opacity-60'
                      : 'min-h-[44px] md:min-h-0 px-gutter-md py-1 rounded-full bg-admin-gray-100 text-admin-gray-500 font-mono text-mono-sm disabled:opacity-60'
                  }
                >
                  {item.isActive ? 'Visible' : 'Hidden'}
                </button>
                <div className="flex gap-gutter-xs">
                  <button
                    type="button"
                    onClick={() => openEditForm(item)}
                    disabled={isBusy}
                    aria-label={`Edit "${label}"`}
                    className="min-h-[44px] md:min-h-[40px] px-gutter-md rounded-md border border-admin-gray-300 font-label text-label-sm disabled:opacity-60"
                  >
                    Edit
                  </button>
                  {pendingDeleteId === item.id ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleDelete(item)}
                        disabled={isBusy}
                        aria-label={`Confirm delete "${label}"`}
                        className="min-h-[40px] px-gutter-md rounded-md bg-error text-on-error font-label text-label-sm disabled:opacity-60"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDeleteId(null)}
                        disabled={isBusy}
                        className="min-h-[40px] px-gutter-md rounded-md border border-admin-gray-300 font-label text-label-sm"
                      >
                        Keep
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setPendingDeleteId(item.id)}
                      disabled={isBusy}
                      aria-label={`Delete "${label}"`}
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
