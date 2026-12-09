import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { MemoryRouter, useInRouterContext } from 'react-router-dom';
import type { GalleryImage, TripAvailabilityStatus, TripSummary } from '../../types/landing';
import { CatalogTripCard } from '../destinations/CatalogTripCard';
import { CarouselImageUploader } from './CarouselImageUploader';

const INPUT_CLASS =
  'min-h-[40px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-sm';
const LABEL_CLASS = 'font-label text-label-sm text-on-surface-variant';
const ICON_BUTTON_CLASS =
  'inline-flex h-9 w-9 items-center justify-center rounded-md border border-outline-variant text-on-surface hover:bg-surface-container disabled:opacity-40';

const AVAILABILITY_OPTIONS: [TripAvailabilityStatus, string][] = [
  ['ACTIVE', 'Active (bookable)'],
  ['SEASONALLY_CLOSED', 'Seasonally closed (browsable, not bookable)'],
  ['HIDDEN', 'Hidden (off the storefront)'],
];

interface TripAvailabilityFieldsProps {
  status: TripAvailabilityStatus;
  reopensLabel: string;
  seasonalNotice: string;
  onChange: (
    patch: Partial<{ availabilityStatus: TripAvailabilityStatus; reopensLabel: string; seasonalNotice: string }>,
  ) => void;
}

/** Off-season controls: the API refuses new bookings while a trip is not ACTIVE. */
export function TripAvailabilityFields({
  status,
  reopensLabel,
  seasonalNotice,
  onChange,
}: TripAvailabilityFieldsProps) {
  return (
    <fieldset className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm rounded-lg border border-outline-variant p-gutter-md">
      <legend className="px-1 font-label text-label-lg text-on-surface">Season &amp; availability</legend>
      <label className="flex flex-col gap-1 md:col-span-2">
        <span className={LABEL_CLASS}>Availability</span>
        <select
          value={status}
          onChange={(e) => onChange({ availabilityStatus: e.target.value as TripAvailabilityStatus })}
          className={INPUT_CLASS}
        >
          {AVAILABILITY_OPTIONS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className={LABEL_CLASS}>Reopening label (e.g. Reopens October 2027)</span>
        <input
          type="text"
          maxLength={80}
          value={reopensLabel}
          onChange={(e) => onChange({ reopensLabel: e.target.value })}
          className={INPUT_CLASS}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className={LABEL_CLASS}>Seasonal notice</span>
        <textarea
          rows={2}
          maxLength={500}
          value={seasonalNotice}
          onChange={(e) => onChange({ seasonalNotice: e.target.value })}
          className={`${INPUT_CLASS} py-2`}
        />
      </label>
    </fieldset>
  );
}

interface TripGalleryEditorProps {
  images: GalleryImage[];
  /** Default alt text for new uploads (the trip title). */
  defaultAlt: string;
  getToken: () => Promise<string | null>;
  onChange: (images: GalleryImage[]) => void;
  /** Appends one uploaded photo; must update state functionally (uploads arrive in sequence). */
  onAppend: (image: GalleryImage) => void;
}

/** Trek gallery photos: upload several at once, edit alt/caption, reorder and remove. */
export function TripGalleryEditor({ images, defaultAlt, getToken, onChange, onAppend }: TripGalleryEditorProps) {
  const update = (index: number, patch: Partial<GalleryImage>) =>
    onChange(images.map((image, i) => (i === index ? { ...image, ...patch } : image)));
  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= images.length) return;
    const next = [...images];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  return (
    <fieldset data-testid="trip-gallery-editor" className="flex flex-col gap-gutter-sm rounded-lg border border-outline-variant p-gutter-md">
      <legend className="px-1 font-label text-label-lg text-on-surface">
        Gallery photos ({images.length})
      </legend>
      {images.length > 0 && (
        <ol className="flex flex-col gap-gutter-sm">
          {images.map((image, index) => (
            <li key={`${image.url}-${index}`} className="grid grid-cols-[72px_1fr_auto] items-start gap-gutter-sm">
              <img src={image.url} alt="" className="h-[72px] w-[72px] rounded-md object-cover bg-surface-container" />
              <div className="flex flex-col gap-1">
                <input
                  type="text"
                  aria-label={`Photo ${index + 1} alt text`}
                  maxLength={300}
                  value={image.alt}
                  onChange={(e) => update(index, { alt: e.target.value })}
                  className={INPUT_CLASS}
                />
                <input
                  type="text"
                  aria-label={`Photo ${index + 1} caption`}
                  placeholder="Caption (optional)"
                  maxLength={200}
                  value={image.caption ?? ''}
                  onChange={(e) => update(index, { caption: e.target.value || null })}
                  className={INPUT_CLASS}
                />
              </div>
              <div className="flex flex-col gap-1 sm:flex-row">
                <button
                  type="button"
                  aria-label={`Move photo ${index + 1} up`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                  className={ICON_BUTTON_CLASS}
                >
                  <ArrowUp className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`Move photo ${index + 1} down`}
                  disabled={index === images.length - 1}
                  onClick={() => move(index, 1)}
                  className={ICON_BUTTON_CLASS}
                >
                  <ArrowDown className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`Remove photo ${index + 1}`}
                  onClick={() => onChange(images.filter((_, i) => i !== index))}
                  className={`${ICON_BUTTON_CLASS} text-error`}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}
      <CarouselImageUploader
        label="Add gallery photos"
        multiple
        getToken={getToken}
        onUploaded={(uploaded) => onAppend({ url: uploaded.url, alt: defaultAlt, caption: null })}
      />
    </fieldset>
  );
}

/** The storefront catalog card rendered from unsaved edits, off-season badge included. */
export function AdminTripCardPreview({ trip }: { trip: TripSummary }) {
  // The card renders links; embedded forms outside the app router still get a preview.
  const inRouter = useInRouterContext();
  return (
    <section aria-label="Card live preview" data-testid="trip-card-preview" className="flex flex-col gap-gutter-xs">
      <h3 className="font-label text-label-lg text-on-surface">Live card preview (unsaved)</h3>
      <div className="max-w-[360px] pointer-events-none" inert>
        {inRouter ? (
          <CatalogTripCard trip={trip} />
        ) : (
          <MemoryRouter>
            <CatalogTripCard trip={trip} />
          </MemoryRouter>
        )}
      </div>
    </section>
  );
}

interface TripAvailabilityQuickSelectProps {
  tripTitle: string;
  status: TripAvailabilityStatus;
  disabled?: boolean;
  onSelect: (status: TripAvailabilityStatus) => void;
}

const QUICK_LABELS: Record<TripAvailabilityStatus, string> = {
  ACTIVE: 'Active',
  SEASONALLY_CLOSED: 'Season closed',
  HIDDEN: 'Hidden',
};

/** One-step availability switch on a trip row; saves immediately. */
export function TripAvailabilityQuickSelect({
  tripTitle,
  status,
  disabled,
  onSelect,
}: TripAvailabilityQuickSelectProps) {
  return (
    <select
      aria-label={`Availability for "${tripTitle}"`}
      value={status}
      disabled={disabled}
      onChange={(e) => onSelect(e.target.value as TripAvailabilityStatus)}
      className={`min-h-[32px] rounded-full border px-2 font-label text-label-sm ${
        status === 'ACTIVE'
          ? 'border-success/50 text-success'
          : status === 'SEASONALLY_CLOSED'
            ? 'border-accent text-accent-ink'
            : 'border-outline-variant text-on-surface-variant'
      }`}
    >
      {(Object.keys(QUICK_LABELS) as TripAvailabilityStatus[]).map((value) => (
        <option key={value} value={value}>
          {QUICK_LABELS[value]}
        </option>
      ))}
    </select>
  );
}
