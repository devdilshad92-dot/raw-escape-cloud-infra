import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Eye,
  ExternalLink,
  FolderOpen,
  Plus,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  createAdminPage,
  deleteAdminPage,
  fetchAdminPages,
  updateAdminPage,
} from '../../services/cmsDepthApi';
import type {
  AdminContentPage,
  MediaAsset,
  PageBlock,
  PageKind,
  PageStatus,
} from '../../types/cmsDepth';
import type { AdminTrip } from '../../types/admin';
import type { TripSummary } from '../../types/landing';
import {
  cleanPageBlocks,
  isoToIstInputValue,
  istInputValueToIso,
  pageBlockError,
  scheduleLabel,
  slugifyTitle,
} from '../../utils/cmsDepthHelpers';
import { ContentBlockRenderer } from '../public/ContentBlockRenderer';
import {
  ADMIN_FIELD_INPUT,
  ADMIN_FIELD_LABEL,
  statusBadgeClass,
} from './AdminFormPrimitives';
import { AdminRedirectsPanel } from './AdminRedirectsPanel';
import { MediaPickerModal } from './MediaPickerModal';
import { SeoFieldsPanel, type SeoValues } from './SeoFieldsPanel';

interface AdminPagesSectionProps {
  getToken: () => Promise<string | null>;
  trips?: AdminTrip[];
  canManageRedirects?: boolean;
}

type SubView = 'pages' | 'redirects';

const BLOCK_TYPE_OPTIONS: Array<{ value: PageBlock['type']; label: string }> = [
  { value: 'heading', label: 'Heading' },
  { value: 'paragraph', label: 'Paragraph' },
  { value: 'list', label: 'List' },
  { value: 'image', label: 'Image' },
  { value: 'quote', label: 'Quote' },
  { value: 'trip_cards', label: 'Trip cards' },
  { value: 'cta', label: 'Call to action' },
];

function createEmptyBlock(type: PageBlock['type']): PageBlock {
  switch (type) {
    case 'heading':
      return { type: 'heading', level: 2, text: '' };
    case 'paragraph':
      return { type: 'paragraph', text: '' };
    case 'list':
      return { type: 'list', ordered: false, items: [''] };
    case 'image':
      return { type: 'image', url: '', alt: '', caption: '' };
    case 'quote':
      return { type: 'quote', text: '', author: '' };
    case 'trip_cards':
      return { type: 'trip_cards', heading: '', tripSlugs: [] };
    case 'cta':
      return { type: 'cta', heading: '', body: '', label: 'Explore trips', href: '/destinations' };
  }
}

function pagePublicPath(kind: PageKind, slug: string): string {
  return kind === 'ARTICLE' ? `/journal/${slug}` : `/p/${slug}`;
}

export function AdminPagesSection({
  getToken,
  trips = [],
  canManageRedirects = false,
}: AdminPagesSectionProps) {
  const [subView, setSubView] = useState<SubView>('pages');
  const [pages, setPages] = useState<AdminContentPage[]>([]);
  const [kindFilter, setKindFilter] = useState<'ALL' | PageKind>('ALL');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Editor state
  const [isEditing, setIsEditing] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState(false);
  const [kind, setKind] = useState<PageKind>('LANDING');
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [excerpt, setExcerpt] = useState('');
  const [coverImageUrl, setCoverImageUrl] = useState('');
  const [coverImageAlt, setCoverImageAlt] = useState('');
  const [blocks, setBlocks] = useState<PageBlock[]>([createEmptyBlock('paragraph')]);
  const [status, setStatus] = useState<PageStatus>('DRAFT');
  const [publishAt, setPublishAt] = useState('');
  const [seo, setSeo] = useState<SeoValues>({
    seoTitle: '',
    seoDescription: '',
    seoImageUrl: '',
    seoNoindex: false,
  });
  const [newBlockType, setNewBlockType] = useState<PageBlock['type']>('paragraph');
  /** Where a library image goes: the cover, a block index, or nowhere (closed). */
  const [pickerTarget, setPickerTarget] = useState<'cover' | number | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const loadPages = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) return;
      const list = await fetchAdminPages(token);
      setPages(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load pages.');
    } finally {
      setIsLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    void loadPages();
  }, [loadPages]);

  // Visitors only see published trips, so the preview shows the same ones.
  const previewTrips: TripSummary[] = trips.filter((t) => t.isPublished).map((t) => ({
    id: t.id,
    slug: t.slug,
    title: t.title,
    locationSummary: t.locationSummary,
    durationLabel: t.durationLabel,
    difficulty: t.difficulty,
    shortDescription: t.shortDescription,
    basePriceInr: t.basePriceInr,
    priceFormatted: `₹${t.basePriceInr.toLocaleString('en-IN')}`,
    originalPriceInr: t.originalPriceInr,
    originalPriceFormatted:
      t.originalPriceInr != null ? `₹${t.originalPriceInr.toLocaleString('en-IN')}` : null,
    coverImageUrl: t.coverImageUrl,
    coverImageAlt: t.coverImageAlt,
    categories: [],
    upcomingBatchesCount: 0,
    nextBatchDate: null,
    isFeatured: t.isFeatured,
  }));

  const openNew = (defaultKind: PageKind = 'LANDING') => {
    setEditingId(null);
    setKind(defaultKind);
    setTitle('');
    setSlug('');
    setSlugTouched(false);
    setExcerpt('');
    setCoverImageUrl('');
    setCoverImageAlt('');
    setBlocks([createEmptyBlock('heading'), createEmptyBlock('paragraph')]);
    setStatus('DRAFT');
    setPublishAt('');
    setSeo({ seoTitle: '', seoDescription: '', seoImageUrl: '', seoNoindex: false });
    setPreviewMode(false);
    setFormError(null);
    setStatusMessage(null);
    setIsEditing(true);
  };

  const openEdit = (page: AdminContentPage) => {
    setEditingId(page.id);
    setKind(page.kind);
    setTitle(page.title);
    setSlug(page.slug);
    setSlugTouched(true);
    setExcerpt(page.excerpt ?? '');
    setCoverImageUrl(page.coverImageUrl ?? '');
    setCoverImageAlt(page.coverImageAlt ?? '');
    setBlocks(page.blocks.length > 0 ? page.blocks : [createEmptyBlock('paragraph')]);
    setStatus(page.status);
    setPublishAt(isoToIstInputValue(page.publishAt));
    setSeo({
      seoTitle: page.seoTitle ?? '',
      seoDescription: page.seoDescription ?? '',
      seoImageUrl: page.seoImageUrl ?? '',
      seoNoindex: page.seoNoindex,
    });
    setPreviewMode(false);
    setFormError(null);
    setStatusMessage(null);
    setIsEditing(true);
  };

  const moveBlock = (index: number, delta: -1 | 1) => {
    setBlocks((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      [copy[index], copy[target]] = [copy[target], copy[index]];
      return copy;
    });
  };

  const updateBlock = (index: number, next: PageBlock) => {
    setBlocks((prev) => prev.map((b, i) => (i === index ? next : b)));
  };

  const removeBlock = (index: number) => {
    setBlocks((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setStatusMessage(null);
    const trimmedTitle = title.trim();
    const trimmedSlug = slug.trim().toLowerCase();
    if (trimmedTitle.length < 2) {
      setFormError('Title must be at least 2 characters.');
      return;
    }
    if (!/^[a-z0-9-]{2,120}$/.test(trimmedSlug)) {
      setFormError('Slug must use lowercase letters, numbers, and hyphens only.');
      return;
    }

    const blockProblem = pageBlockError(blocks);
    if (blockProblem) {
      setFormError(blockProblem);
      return;
    }

    setIsSaving(true);
    try {
      const token = await getToken();
      if (!token) return;
      const common = {
        slug: trimmedSlug,
        title: trimmedTitle,
        excerpt: excerpt.trim() || null,
        coverImageUrl: coverImageUrl.trim() || null,
        coverImageAlt: coverImageAlt.trim() || null,
        blocks: cleanPageBlocks(blocks),
        seoTitle: seo.seoTitle.trim() || null,
        seoDescription: seo.seoDescription.trim() || null,
        seoImageUrl: seo.seoImageUrl.trim() || null,
        seoNoindex: seo.seoNoindex,
        status,
        publishAt: istInputValueToIso(publishAt),
      };
      if (editingId) {
        const updated = await updateAdminPage(token, editingId, common);
        setPages((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        setStatusMessage(`Saved "${updated.title}".`);
      } else {
        const created = await createAdminPage(token, { kind, ...common });
        setPages((prev) => [created, ...prev]);
        setStatusMessage(`Created "${created.title}".`);
      }
      setIsEditing(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save page.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (page: AdminContentPage) => {
    if (!window.confirm(`Delete "${page.title}"? This cannot be undone.`)) return;
    setError(null);
    setStatusMessage(null);
    try {
      const token = await getToken();
      if (!token) return;
      await deleteAdminPage(token, page.id);
      setPages((prev) => prev.filter((p) => p.id !== page.id));
      setStatusMessage(`Deleted "${page.title}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete page.');
    }
  };

  const filteredPages =
    kindFilter === 'ALL' ? pages : pages.filter((p) => p.kind === kindFilter);

  const libraryButton = (target: 'cover' | number, label: string) => (
    <button
      type="button"
      onClick={() => setPickerTarget(target)}
      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-admin-gray-200 bg-white px-3 text-sm font-medium text-admin-gray-800 hover:bg-admin-gray-50 sm:w-fit"
    >
      <FolderOpen className="h-4 w-4" aria-hidden="true" />
      {label}
    </button>
  );

  const handleLibrarySelect = (asset: MediaAsset) => {
    if (pickerTarget === 'cover') {
      setCoverImageUrl(asset.url);
      if (!coverImageAlt.trim()) setCoverImageAlt(asset.altText);
    } else if (pickerTarget !== null) {
      const block = blocks[pickerTarget];
      if (block?.type === 'image') {
        updateBlock(pickerTarget, {
          ...block,
          url: asset.url,
          alt: block.alt.trim() ? block.alt : asset.altText,
        });
      }
    }
  };

  return (
    <section aria-labelledby="pages-heading" className="studio-card flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-admin-gray-200/70 pb-4">
        <div>
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-admin-green-800">
            Content &amp; SEO
          </p>
          <h2
            id="pages-heading"
            className="font-admin-display text-2xl font-bold tracking-tight text-admin-gray-900"
          >
            Pages &amp; Journal
          </h2>
        </div>

        {canManageRedirects && !isEditing && (
          <div
            role="tablist"
            aria-label="Pages and redirects"
            className="flex gap-1 rounded-full border border-admin-gray-200 bg-admin-gray-50 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={subView === 'pages'}
              onClick={() => setSubView('pages')}
              className={`min-h-[44px] rounded-full px-4 text-sm font-medium transition-colors ${
                subView === 'pages'
                  ? 'bg-white text-admin-green-800 shadow-sm'
                  : 'text-admin-gray-600 hover:text-admin-gray-900'
              }`}
            >
              Pages &amp; Journal
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subView === 'redirects'}
              onClick={() => setSubView('redirects')}
              className={`min-h-[44px] rounded-full px-4 text-sm font-medium transition-colors ${
                subView === 'redirects'
                  ? 'bg-white text-admin-green-800 shadow-sm'
                  : 'text-admin-gray-600 hover:text-admin-gray-900'
              }`}
            >
              Redirects
            </button>
          </div>
        )}
      </div>

      {subView === 'redirects' && canManageRedirects ? (
        <AdminRedirectsPanel getToken={getToken} />
      ) : isEditing ? (
        <form onSubmit={handleSave} className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setIsEditing(false)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-admin-gray-200 bg-white px-4 text-sm font-medium text-admin-gray-800 hover:bg-admin-gray-50"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to list
            </button>
            <button
              type="button"
              onClick={() => setPreviewMode((p) => !p)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-admin-gray-200 bg-white px-4 text-sm font-medium text-admin-gray-800 hover:bg-admin-gray-50"
            >
              <Eye className="h-4 w-4" aria-hidden="true" />
              {previewMode ? 'Back to editor' : 'Preview'}
            </button>
          </div>

          {previewMode ? (
            <div className="admin-light-preserve rounded-2xl border border-admin-gray-200 bg-background p-5 sm:p-8">
              <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-champagne-ink">
                Preview · {pagePublicPath(kind, slug || 'your-slug')}
              </p>
              <h3 className="font-headline text-3xl font-semibold text-primary">
                {title || 'Untitled page'}
              </h3>
              {excerpt && <p className="mt-2 text-base text-on-surface-variant">{excerpt}</p>}
              <div className="mt-6">
                <ContentBlockRenderer blocks={blocks} catalogTrips={previewTrips} />
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className={ADMIN_FIELD_LABEL}>Type</span>
                  <select
                    value={kind}
                    disabled={Boolean(editingId)}
                    onChange={(e) => setKind(e.target.value as PageKind)}
                    className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base disabled:opacity-60`}
                  >
                    <option value="LANDING">Landing page (/p/slug)</option>
                    <option value="ARTICLE">Journal article (/journal/slug)</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className={ADMIN_FIELD_LABEL}>Status</span>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as PageStatus)}
                    className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base`}
                  >
                    <option value="DRAFT">Draft</option>
                    <option value="PUBLISHED">Published</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1 sm:col-span-2">
                  <span className={ADMIN_FIELD_LABEL}>Title</span>
                  <input
                    type="text"
                    required
                    maxLength={200}
                    value={title}
                    onChange={(e) => {
                      const next = e.target.value;
                      setTitle(next);
                      if (!slugTouched && !editingId) setSlug(slugifyTitle(next));
                    }}
                    placeholder="e.g. Winter Packing Guide"
                    className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base`}
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className={ADMIN_FIELD_LABEL}>Slug</span>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={slug}
                    onChange={(e) => {
                      setSlugTouched(true);
                      setSlug(e.target.value);
                    }}
                    placeholder="winter-packing-guide"
                    className={`${ADMIN_FIELD_INPUT} min-h-[44px] font-mono text-base`}
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className={ADMIN_FIELD_LABEL}>Publish at (IST)</span>
                  <input
                    type="datetime-local"
                    value={publishAt}
                    onChange={(e) => setPublishAt(e.target.value)}
                    className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base`}
                  />
                </label>

                <label className="flex flex-col gap-1 sm:col-span-2">
                  <span className={ADMIN_FIELD_LABEL}>Excerpt (optional)</span>
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={excerpt}
                    onChange={(e) => setExcerpt(e.target.value)}
                    placeholder="Short summary for cards and previews"
                    className={`${ADMIN_FIELD_INPUT} min-h-[68px] py-2 text-base`}
                  />
                </label>

                <div className="flex flex-col gap-2">
                  <label className="flex flex-col gap-1">
                  <span className={ADMIN_FIELD_LABEL}>Cover image URL (optional)</span>
                  <input
                    type="text"
                    maxLength={500}
                    value={coverImageUrl}
                    onChange={(e) => setCoverImageUrl(e.target.value)}
                    placeholder="https://... or /media/..."
                    className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base`}
                  />
                  </label>
                  {libraryButton('cover', 'Choose cover from library')}
                </div>

                <label className="flex flex-col gap-1">
                  <span className={ADMIN_FIELD_LABEL}>Cover alt text</span>
                  <input
                    type="text"
                    maxLength={300}
                    value={coverImageAlt}
                    onChange={(e) => setCoverImageAlt(e.target.value)}
                    placeholder="Describe the cover image"
                    className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base`}
                  />
                </label>
              </div>

              <div className="flex flex-col gap-3 rounded-2xl border border-admin-gray-200 bg-admin-gray-50/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-admin-gray-900">
                    Content blocks ({blocks.length})
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Block type to add"
                      value={newBlockType}
                      onChange={(e) => setNewBlockType(e.target.value as PageBlock['type'])}
                      className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base`}
                    >
                      {BLOCK_TYPE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setBlocks((prev) => [...prev, createEmptyBlock(newBlockType)])}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white border border-admin-gray-300 px-3.5 text-sm font-medium text-admin-gray-900 hover:bg-admin-gray-100"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      Add block
                    </button>
                  </div>
                </div>

                {blocks.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-admin-gray-300 p-4 text-center text-sm text-admin-gray-500">
                    No blocks yet. Add a heading, paragraph, image, or CTA block above.
                  </p>
                ) : (
                  <div className="flex flex-col gap-3">
                    {blocks.map((block, index) => (
                      <div
                        key={index}
                        className="rounded-xl border border-admin-gray-200 bg-white p-3.5 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold uppercase tracking-wide text-admin-gray-600">
                            {BLOCK_TYPE_OPTIONS.find((o) => o.value === block.type)?.label ??
                              block.type}{' '}
                            #{index + 1}
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={index === 0}
                              onClick={() => moveBlock(index, -1)}
                              aria-label={`Move block ${index + 1} up`}
                              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-admin-gray-200 text-admin-gray-700 hover:bg-admin-gray-50 disabled:opacity-40"
                            >
                              <ArrowUp className="h-4 w-4" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              disabled={index === blocks.length - 1}
                              onClick={() => moveBlock(index, 1)}
                              aria-label={`Move block ${index + 1} down`}
                              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-admin-gray-200 text-admin-gray-700 hover:bg-admin-gray-50 disabled:opacity-40"
                            >
                              <ArrowDown className="h-4 w-4" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeBlock(index)}
                              aria-label={`Remove block ${index + 1}`}
                              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>
                        </div>

                        {block.type === 'heading' && (
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                            <select
                              aria-label="Heading level"
                              value={block.level}
                              onChange={(e) =>
                                updateBlock(index, {
                                  ...block,
                                  level: Number(e.target.value) as 2 | 3 | 4,
                                })
                              }
                              className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base`}
                            >
                              <option value={2}>H2</option>
                              <option value={3}>H3</option>
                              <option value={4}>H4</option>
                            </select>
                            <input
                              type="text"
                              maxLength={200}
                              value={block.text}
                              onChange={(e) =>
                                updateBlock(index, { ...block, text: e.target.value })
                              }
                              placeholder="Heading text"
                              aria-label={`Block ${index + 1}: heading text`}
                              className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base sm:col-span-3`}
                            />
                          </div>
                        )}

                        {block.type === 'paragraph' && (
                          <textarea
                            rows={3}
                            maxLength={4000}
                            value={block.text}
                            onChange={(e) =>
                              updateBlock(index, { ...block, text: e.target.value })
                            }
                            placeholder="Write plain-text paragraph content..."
                            aria-label={`Block ${index + 1}: paragraph text`}
                            className={`${ADMIN_FIELD_INPUT} min-h-[88px] py-2 text-base`}
                          />
                        )}

                        {block.type === 'list' && (
                          <div className="space-y-2">
                            <label className="studio-raw flex min-h-[44px] w-fit cursor-pointer items-center gap-2 text-sm">
                              <input
                                type="checkbox"
                                checked={block.ordered}
                                onChange={(e) =>
                                  updateBlock(index, { ...block, ordered: e.target.checked })
                                }
                              />
                              <span>Numbered list</span>
                            </label>
                            <textarea
                              rows={3}
                              value={block.items.join('\n')}
                              onChange={(e) =>
                                updateBlock(index, {
                                  ...block,
                                  items: e.target.value.split('\n'),
                                })
                              }
                              placeholder="One item per line"
                              aria-label={`Block ${index + 1}: list items, one per line`}
                              className={`${ADMIN_FIELD_INPUT} min-h-[88px] py-2 text-base`}
                            />
                          </div>
                        )}

                        {block.type === 'image' && (
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <input
                              type="text"
                              maxLength={500}
                              value={block.url}
                              onChange={(e) =>
                                updateBlock(index, { ...block, url: e.target.value })
                              }
                              placeholder="Image URL (https:// or /path)"
                              aria-label={`Block ${index + 1}: image address`}
                              className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base sm:col-span-2`}
                            />
                            <div className="sm:col-span-2">
                              {libraryButton(index, 'Choose image from library')}
                            </div>
                            <input
                              type="text"
                              maxLength={300}
                              value={block.alt}
                              onChange={(e) =>
                                updateBlock(index, { ...block, alt: e.target.value })
                              }
                              placeholder="Alt text (required)"
                              aria-label={`Block ${index + 1}: image alt text`}
                              className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base`}
                            />
                            <input
                              type="text"
                              maxLength={300}
                              value={block.caption ?? ''}
                              onChange={(e) =>
                                updateBlock(index, { ...block, caption: e.target.value })
                              }
                              placeholder="Caption (optional)"
                              aria-label={`Block ${index + 1}: caption`}
                              className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base`}
                            />
                          </div>
                        )}

                        {block.type === 'quote' && (
                          <div className="space-y-2">
                            <textarea
                              rows={2}
                              maxLength={1000}
                              value={block.text}
                              onChange={(e) =>
                                updateBlock(index, { ...block, text: e.target.value })
                              }
                              placeholder="Quote text"
                              aria-label={`Block ${index + 1}: quote text`}
                              className={`${ADMIN_FIELD_INPUT} min-h-[68px] py-2 text-base`}
                            />
                            <input
                              type="text"
                              maxLength={120}
                              value={block.author ?? ''}
                              onChange={(e) =>
                                updateBlock(index, { ...block, author: e.target.value })
                              }
                              placeholder="Author (optional)"
                              aria-label={`Block ${index + 1}: quote author`}
                              className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base`}
                            />
                          </div>
                        )}

                        {block.type === 'trip_cards' && (
                          <div className="space-y-2">
                            <input
                              type="text"
                              maxLength={160}
                              value={block.heading ?? ''}
                              onChange={(e) =>
                                updateBlock(index, { ...block, heading: e.target.value })
                              }
                              placeholder="Section heading (optional)"
                              aria-label={`Block ${index + 1}: section heading`}
                              className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base`}
                            />
                            <fieldset className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-admin-gray-200 p-2">
                              <legend className="px-1 text-xs font-medium text-admin-gray-700">
                                Trips to show
                              </legend>
                              {trips.length === 0 && (
                                <p className="p-2 text-sm text-admin-gray-500">No trips yet.</p>
                              )}
                              {trips.map((trip) => (
                                <label
                                  key={trip.id}
                                  className="studio-raw flex min-h-[44px] cursor-pointer items-center gap-2.5 px-1 text-sm text-admin-gray-800"
                                >
                                  <input
                                    type="checkbox"
                                    checked={block.tripSlugs.includes(trip.slug)}
                                    onChange={(e) =>
                                      updateBlock(index, {
                                        ...block,
                                        tripSlugs: e.target.checked
                                          ? [...block.tripSlugs, trip.slug]
                                          : block.tripSlugs.filter((slug) => slug !== trip.slug),
                                      })
                                    }
                                  />
                                  <span>
                                    {trip.title}
                                    {!trip.isPublished && ' (draft, hidden from visitors)'}
                                  </span>
                                </label>
                              ))}
                            </fieldset>
                          </div>
                        )}

                        {block.type === 'cta' && (
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <input
                              type="text"
                              maxLength={160}
                              value={block.heading ?? ''}
                              onChange={(e) =>
                                updateBlock(index, { ...block, heading: e.target.value })
                              }
                              placeholder="Heading (optional)"
                              aria-label={`Block ${index + 1}: heading`}
                              className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base`}
                            />
                            <input
                              type="text"
                              maxLength={80}
                              value={block.label}
                              onChange={(e) =>
                                updateBlock(index, { ...block, label: e.target.value })
                              }
                              placeholder="Button label"
                              aria-label={`Block ${index + 1}: button label`}
                              className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base`}
                            />
                            <input
                              type="text"
                              maxLength={500}
                              value={block.body ?? ''}
                              onChange={(e) =>
                                updateBlock(index, { ...block, body: e.target.value })
                              }
                              placeholder="Short supporting line (optional)"
                              aria-label={`Block ${index + 1}: supporting line`}
                              className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base`}
                            />
                            <input
                              type="text"
                              maxLength={500}
                              value={block.href}
                              onChange={(e) =>
                                updateBlock(index, { ...block, href: e.target.value })
                              }
                              placeholder="/destinations or https://..."
                              aria-label={`Block ${index + 1}: button link`}
                              className={`${ADMIN_FIELD_INPUT} min-h-[44px] font-mono text-base`}
                            />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <SeoFieldsPanel
                idPrefix="page-seo"
                values={seo}
                fallbackTitle={title}
                fallbackDescription={excerpt}
                fallbackImageUrl={coverImageUrl}
                previewPath={pagePublicPath(kind, slug || 'your-slug')}
                onChange={setSeo}
              />
            </>
          )}

          {formError && (
            <p role="alert" className="text-sm text-red-700">
              {formError}
            </p>
          )}

          <div className="sticky bottom-[var(--admin-thumbbar-h)] z-10 flex items-center justify-end gap-2 rounded-t-xl border-t border-admin-gray-200 bg-white/95 px-3 py-3 backdrop-blur-sm">
            <button
              type="button"
              onClick={() => setIsEditing(false)}
              className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-4 text-sm font-medium text-admin-gray-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="min-h-[44px] rounded-xl bg-admin-green-800 px-6 text-sm font-semibold text-white hover:bg-admin-green-900 disabled:opacity-50"
            >
              {isSaving ? 'Saving...' : editingId ? 'Save page' : 'Create page'}
            </button>
          </div>
        </form>
      ) : (
        <div className="flex flex-col gap-4">
          {statusMessage && (
            <p role="status" className="rounded-xl bg-admin-green-50 px-4 py-2.5 text-sm text-admin-green-800">
              {statusMessage}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter pages by type">
              {(['ALL', 'LANDING', 'ARTICLE'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setKindFilter(k)}
                  className={`min-h-[44px] rounded-full border px-3.5 text-sm font-medium ${
                    kindFilter === k
                      ? 'border-admin-green-800 bg-admin-green-50 text-admin-green-800'
                      : 'border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-50'
                  }`}
                >
                  {k === 'ALL' ? 'All' : k === 'LANDING' ? 'Landing pages' : 'Journal articles'}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => openNew('LANDING')}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-admin-green-800 px-4 text-sm font-semibold text-white hover:bg-admin-green-900"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                New landing page
              </button>
              <button
                type="button"
                onClick={() => openNew('ARTICLE')}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-900 hover:bg-admin-gray-50"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                New article
              </button>
            </div>
          </div>

          {isLoading ? (
            <div role="status" className="space-y-3">
              <div className="h-20 animate-pulse rounded-xl bg-admin-gray-100" />
              <div className="h-20 animate-pulse rounded-xl bg-admin-gray-100" />
            </div>
          ) : error ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
              <p className="mb-3">{error}</p>
              <button
                type="button"
                onClick={() => void loadPages()}
                className="min-h-[44px] rounded-lg border border-red-300 bg-white px-4 text-sm font-medium"
              >
                Retry
              </button>
            </div>
          ) : filteredPages.length === 0 ? (
            <div className="rounded-xl border border-dashed border-admin-gray-300 p-8 text-center text-sm text-admin-gray-500">
              No pages yet. Create a landing page or journal article to get started.
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {filteredPages.map((page) => {
                const publicPath = pagePublicPath(page.kind, page.slug);
                const schedule = scheduleLabel({
                  isPublished: page.status === 'PUBLISHED',
                  publishAt: page.publishAt,
                });
                return (
                  <li
                    key={page.id}
                    className="flex flex-col gap-3 rounded-2xl border border-admin-gray-200 bg-white p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-admin-gray-500">
                          {page.kind === 'ARTICLE' ? 'Journal article' : 'Landing page'}
                        </p>
                        <h3 className="truncate text-base font-semibold text-admin-gray-900">
                          {page.title}
                        </h3>
                        <p className="truncate font-mono text-xs text-admin-gray-500">
                          {publicPath}
                        </p>
                      </div>
                      <span className={statusBadgeClass(schedule ? 'DRAFT' : page.status)}>
                        {page.status !== 'PUBLISHED' ? 'Draft' : schedule ? 'Scheduled' : 'Published'}
                      </span>
                    </div>
                    {schedule && <p className="text-xs text-admin-gray-600">{schedule}</p>}
                    <div className="mt-auto flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEdit(page)}
                        className="min-h-[44px] rounded-lg border border-admin-gray-200 bg-white px-3.5 text-sm font-medium text-admin-gray-800 hover:bg-admin-gray-50"
                      >
                        Edit
                      </button>
                      {page.status === 'PUBLISHED' && !schedule && (
                        <a
                          href={publicPath}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-admin-gray-200 bg-white px-3.5 text-sm font-medium text-admin-green-800 hover:bg-admin-gray-50"
                        >
                          View
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDelete(page)}
                        className="ml-auto inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 text-sm font-medium text-red-700 hover:bg-red-100"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                        Delete
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
      <MediaPickerModal
        isOpen={pickerTarget !== null}
        getToken={getToken}
        onSelect={handleLibrarySelect}
        onClose={() => setPickerTarget(null)}
      />
    </section>
  );
}
