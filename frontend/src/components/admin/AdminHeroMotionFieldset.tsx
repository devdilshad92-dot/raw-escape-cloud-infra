import type { AdminSettingsPayload } from '../../types/admin';
import type { AnimationPreset, HeroSlide, SectionLayout } from '../../types/landing';
import { CarouselImageUploader } from './CarouselImageUploader';
import { MAX_HERO_SLIDES, emptyHeroSlide, moveHeroSlide } from '../../utils/heroSlidesDraft';

interface AdminHeroMotionFieldsetProps {
  draft: AdminSettingsPayload;
  onChange: (patch: Partial<AdminSettingsPayload>) => void;
  /** When set, each slide gets a direct photo uploader. */
  getToken?: () => Promise<string | null>;
}

const INPUT_CLASS =
  'min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 text-body-md';
const LABEL_CLASS = 'font-label text-label-sm text-on-surface-variant';
const SMALL_BUTTON_CLASS =
  'min-h-[36px] px-gutter-sm rounded-md border border-outline-variant font-label text-label-sm text-on-surface hover:bg-surface-container disabled:opacity-40';

const PRESET_OPTIONS: [AnimationPreset, string][] = [
  ['CINEMATIC', 'Cinematic: scroll reveals, Ken Burns hero, count-ups'],
  ['SUBTLE', 'Subtle: short, gentle fades'],
  ['NONE', 'None: no decorative motion'],
];

const LAYOUT_OPTIONS: [SectionLayout, string][] = [
  ['CAROUSEL', 'Swipeable carousel'],
  ['GRID', 'Grid'],
];

type SlideTextField = Exclude<keyof HeroSlide, 'id'>;

const SLIDE_FIELDS: [SlideTextField, string, number][] = [
  ['imageUrl', 'Image URL', 500],
  ['imageAlt', 'Image alt text', 300],
  ['badgeText', 'Badge text (optional)', 60],
  ['headline', 'Headline', 240],
  ['subheadline', 'Supporting text (optional)', 1000],
  ['primaryCtaLabel', 'Main button label', 80],
  ['primaryCtaHref', 'Main button link', 300],
  ['secondaryCtaLabel', 'Second button label', 80],
  ['secondaryCtaHref', 'Second button link', 300],
];

/**
 * Hero carousel slides, slide timing, the site-wide motion preset and the stories/gallery
 * layouts. Validation mirrors the API and runs on publish (`normalizeHeroSlides`).
 */
export function AdminHeroMotionFieldset({ draft, onChange, getToken }: AdminHeroMotionFieldsetProps) {
  const slides = draft.heroSlides ?? [];
  const autoplaySeconds = (draft.heroAutoplayMs ?? 0) / 1000;

  const updateSlide = (index: number, field: SlideTextField, value: string) => {
    onChange({
      heroSlides: slides.map((slide, i) => (i === index ? { ...slide, [field]: value } : slide)),
    });
  };

  return (
    <fieldset
      data-testid="hero-motion-fieldset"
      className="flex flex-col gap-gutter-md pt-gutter-md border-t border-outline-variant"
    >
      <legend className="font-label text-label-lg text-on-surface">
        Hero Carousel, Motion &amp; Layouts
      </legend>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
        <label className="flex flex-col gap-1">
          <span className={LABEL_CLASS}>Animation style</span>
          <select
            value={draft.animationPreset ?? 'CINEMATIC'}
            onChange={(e) => onChange({ animationPreset: e.target.value as AnimationPreset })}
            className={INPUT_CLASS}
          >
            {PRESET_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className={LABEL_CLASS}>Seconds per hero slide (0 turns autoplay off)</span>
          <input
            type="number"
            min={0}
            max={20}
            step={0.5}
            value={autoplaySeconds}
            onChange={(e) => {
              const seconds = Number(e.target.value);
              onChange({
                heroAutoplayMs: Number.isFinite(seconds) ? Math.round(seconds * 1000) : 0,
              });
            }}
            className={INPUT_CLASS}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className={LABEL_CLASS}>Traveller stories layout</span>
          <select
            value={draft.storiesLayout ?? 'CAROUSEL'}
            onChange={(e) => onChange({ storiesLayout: e.target.value as SectionLayout })}
            className={INPUT_CLASS}
          >
            {LAYOUT_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className={LABEL_CLASS}>Social gallery layout</span>
          <select
            value={draft.galleryLayout ?? 'CAROUSEL'}
            onChange={(e) => onChange({ galleryLayout: e.target.value as SectionLayout })}
            className={INPUT_CLASS}
          >
            {LAYOUT_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <p className="font-body text-body-sm text-on-surface-variant">
        With no slides, the homepage shows the single hero above. Visitors who ask their device for
        reduced motion always get a still page.
      </p>

      <ol className="flex flex-col gap-gutter-md">
        {slides.map((slide, index) => (
          <li
            key={slide.id}
            data-testid={`admin-hero-slide-${index}`}
            className="flex flex-col gap-gutter-sm p-gutter-md rounded-lg border border-outline-variant bg-surface"
          >
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
              <span className="font-label text-label-md text-on-surface">
                Slide {index + 1}
                {slide.headline.trim() ? `: ${slide.headline.trim()}` : ''}
              </span>
              <div className="flex gap-gutter-xs">
                <button
                  type="button"
                  aria-label={`Move slide ${index + 1} up`}
                  disabled={index === 0}
                  onClick={() => onChange({ heroSlides: moveHeroSlide(slides, index, -1) })}
                  className={SMALL_BUTTON_CLASS}
                >
                  Up
                </button>
                <button
                  type="button"
                  aria-label={`Move slide ${index + 1} down`}
                  disabled={index === slides.length - 1}
                  onClick={() => onChange({ heroSlides: moveHeroSlide(slides, index, 1) })}
                  className={SMALL_BUTTON_CLASS}
                >
                  Down
                </button>
                <button
                  type="button"
                  aria-label={`Remove slide ${index + 1}`}
                  onClick={() => onChange({ heroSlides: slides.filter((_, i) => i !== index) })}
                  className={`${SMALL_BUTTON_CLASS} text-error`}
                >
                  Remove
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
              {SLIDE_FIELDS.map(([field, label, max]) => (
                <label
                  key={field}
                  className={`flex flex-col gap-1 ${field === 'subheadline' ? 'md:col-span-2' : ''}`}
                >
                  <span className={LABEL_CLASS}>
                    Slide {index + 1} {label.charAt(0).toLowerCase() + label.slice(1)}
                  </span>
                  <input
                    type="text"
                    maxLength={max}
                    value={slide[field]}
                    onChange={(e) => updateSlide(index, field, e.target.value)}
                    className={INPUT_CLASS}
                  />
                </label>
              ))}
            </div>
            {getToken && (
              <CarouselImageUploader
                label={`Upload slide ${index + 1} photo`}
                getToken={getToken}
                onUploaded={(image) => updateSlide(index, 'imageUrl', image.url)}
              />
            )}
          </li>
        ))}
      </ol>

      <div>
        <button
          type="button"
          disabled={slides.length >= MAX_HERO_SLIDES}
          onClick={() => onChange({ heroSlides: [...slides, emptyHeroSlide(slides)] })}
          className={SMALL_BUTTON_CLASS}
        >
          Add hero slide ({slides.length}/{MAX_HERO_SLIDES})
        </button>
      </div>
    </fieldset>
  );
}
