import type { BrochureImageQuality, ImageQualityRating } from '../../../types/brochure';

const RATING_LABELS: Record<ImageQualityRating, string> = {
  excellent: 'Excellent',
  good: 'Good',
  acceptable: 'Acceptable',
  limited: 'Limited',
  low: 'Too small',
};

/** Print resolution of every photo in the document, measured after its crop. */
export function PhotoQualityList({ photos }: { photos: BrochureImageQuality[] }) {
  if (photos.length === 0) return null;
  return (
    <details className="rounded-md border border-admin-gray-200 bg-white px-3 py-2">
      <summary className="min-h-[32px] cursor-pointer font-label text-label-sm text-admin-gray-900">
        Photo print quality ({photos.length})
      </summary>
      <ul className="mt-1 flex flex-col gap-1 font-body text-body-sm text-admin-gray-700">
        {photos.map((photo, index) => (
          <li key={`${photo.url}-${index}`} className="flex justify-between gap-3">
            <span>{photo.placement}</span>
            <span className="text-right tabular-nums">
              {photo.rating && photo.effectiveDpi !== null
                ? `${RATING_LABELS[photo.rating]}, ${photo.effectiveDpi} DPI`
                : 'Unknown (not in the media library)'}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
