import { Globe, Share2 } from 'lucide-react';
import { useState } from 'react';
import { ADMIN_FIELD_INPUT, ADMIN_FIELD_LABEL } from './AdminFormPrimitives';

export interface SeoValues {
  seoTitle: string;
  seoDescription: string;
  seoImageUrl: string;
  seoNoindex: boolean;
}

export interface SeoFieldsPanelProps {
  values: SeoValues;
  fallbackTitle: string;
  fallbackDescription: string;
  fallbackImageUrl?: string | null;
  previewPath: string;
  onChange: (next: SeoValues) => void;
  idPrefix?: string;
}

const TITLE_MAX = 70;
const DESC_MAX = 170;

export function SeoFieldsPanel({
  values,
  fallbackTitle,
  fallbackDescription,
  fallbackImageUrl,
  previewPath,
  onChange,
  idPrefix = 'seo',
}: SeoFieldsPanelProps) {
  const [imgFailed, setImgFailed] = useState(false);

  const effectiveTitle = (values.seoTitle.trim() || fallbackTitle || 'Page title').slice(0, 70);
  const effectiveDesc = (
    values.seoDescription.trim() ||
    fallbackDescription ||
    'Add a concise summary so travellers know what to expect.'
  ).slice(0, 170);
  const effectiveImg = values.seoImageUrl.trim() || fallbackImageUrl || '';
  const displayImg = effectiveImg && !imgFailed ? effectiveImg : '';

  const siteHost =
    typeof window !== 'undefined' && window.location?.host
      ? window.location.host
      : 'rawescape.in';

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-admin-gray-200 bg-admin-gray-50/60 p-4">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-admin-gray-900">Search &amp; Social SEO</h4>
        {values.seoNoindex && (
          <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-900">
            Hidden from search
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 sm:col-span-2" htmlFor={`${idPrefix}-title`}>
          <span className="flex items-center justify-between gap-2">
            <span className={ADMIN_FIELD_LABEL}>SEO Title</span>
            <span
              className={`text-xs tabular-nums ${
                values.seoTitle.length > TITLE_MAX ? 'text-red-700 font-semibold' : 'text-admin-gray-500'
              }`}
            >
              {values.seoTitle.length} / {TITLE_MAX}
            </span>
          </span>
          <input
            id={`${idPrefix}-title`}
            type="text"
            maxLength={TITLE_MAX}
            value={values.seoTitle}
            onChange={(e) => onChange({ ...values, seoTitle: e.target.value })}
            placeholder={fallbackTitle || 'Custom title for search results'}
            className={`${ADMIN_FIELD_INPUT} text-base min-h-[44px]`}
          />
        </label>

        <label className="flex flex-col gap-1 sm:col-span-2" htmlFor={`${idPrefix}-description`}>
          <span className="flex items-center justify-between gap-2">
            <span className={ADMIN_FIELD_LABEL}>SEO Description</span>
            <span
              className={`text-xs tabular-nums ${
                values.seoDescription.length > DESC_MAX ? 'text-red-700 font-semibold' : 'text-admin-gray-500'
              }`}
            >
              {values.seoDescription.length} / {DESC_MAX}
            </span>
          </span>
          <textarea
            id={`${idPrefix}-description`}
            rows={2}
            maxLength={DESC_MAX}
            value={values.seoDescription}
            onChange={(e) => onChange({ ...values, seoDescription: e.target.value })}
            placeholder={fallbackDescription || 'Short description shown under the link in search results'}
            className={`${ADMIN_FIELD_INPUT} text-base min-h-[68px] py-2`}
          />
        </label>

        <label className="flex flex-col gap-1 sm:col-span-2" htmlFor={`${idPrefix}-image`}>
          <span className={ADMIN_FIELD_LABEL}>Share Image URL (optional)</span>
          <input
            id={`${idPrefix}-image`}
            type="text"
            maxLength={500}
            value={values.seoImageUrl}
            onChange={(e) => {
              setImgFailed(false);
              onChange({ ...values, seoImageUrl: e.target.value });
            }}
            placeholder="https://... or /media/..."
            className={`${ADMIN_FIELD_INPUT} text-base min-h-[44px]`}
          />
        </label>

        <label className="studio-raw flex min-h-[44px] cursor-pointer items-center gap-2.5 text-sm text-admin-gray-800 sm:col-span-2">
          <input
            type="checkbox"
            checked={values.seoNoindex}
            onChange={(e) => onChange({ ...values, seoNoindex: e.target.checked })}
            className="h-4 w-4 rounded border-admin-gray-300 text-admin-green-800 focus:ring-admin-green-800"
          />
          <span>Exclude from search engines and sitemap (noindex)</span>
        </label>
      </div>

      <div className="grid grid-cols-1 gap-3 pt-1 lg:grid-cols-2">
        <div className="rounded-xl border border-admin-gray-200 bg-white p-3.5">
          <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-admin-gray-500">
            <Globe className="h-3.5 w-3.5" aria-hidden="true" />
            Search preview
          </p>
          <p className="truncate text-xs text-admin-green-800">
            {siteHost}
            {previewPath}
          </p>
          <p className="mt-0.5 line-clamp-1 text-base font-medium text-blue-800">{effectiveTitle}</p>
          <p className="mt-0.5 line-clamp-2 text-xs text-admin-gray-600">{effectiveDesc}</p>
        </div>

        <div className="overflow-hidden rounded-xl border border-admin-gray-200 bg-white">
          <p className="flex items-center gap-1.5 border-b border-admin-gray-100 px-3.5 py-2 text-[11px] font-semibold uppercase tracking-wide text-admin-gray-500">
            <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
            Share card preview
          </p>
          {displayImg ? (
            <img
              src={displayImg}
              alt=""
              onError={() => setImgFailed(true)}
              className="h-28 w-full object-cover"
            />
          ) : (
            <div className="flex h-20 items-center justify-center bg-admin-gray-100 text-xs text-admin-gray-500">
              No share image selected
            </div>
          )}
          <div className="px-3.5 py-2.5">
            <p className="truncate text-[11px] uppercase tracking-wide text-admin-gray-500">
              {siteHost}
            </p>
            <p className="mt-0.5 line-clamp-1 text-sm font-semibold text-admin-gray-900">
              {effectiveTitle}
            </p>
            <p className="mt-0.5 line-clamp-2 text-xs text-admin-gray-600">{effectiveDesc}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
