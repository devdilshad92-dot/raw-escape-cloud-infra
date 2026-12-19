/** What a trek still needs, following the same rules Save uses. */

export type CompletenessLevel = 'save' | 'publish' | 'recommended' | 'optional';
export type CompletenessTab = 'basics' | 'itinerary' | 'gallery' | 'brochure';

export interface CompletenessItem {
  key: string;
  label: string;
  tab: CompletenessTab;
  level: CompletenessLevel;
  done: boolean;
  focusSelector: string;
}

export interface CompletenessInput {
  isNew: boolean;
  slug: string;
  title: string;
  locationSummary: string;
  durationLabel: string;
  difficulty: string;
  coverImageUrl: string;
  latitude: string;
  longitude: string;
  itinerary: { title: string; description: string; altitudeText: string }[];
  /** False when the saved itinerary and lists could not be loaded, so they are not judged. */
  structuredLoaded: boolean;
  region: string;
  maxAltitudeM: string;
  shortDescription: string;
  description: string;
  inclusionsText: string;
  exclusionsText: string;
  packingText: string;
  pickupPoints: { name: string; time: string }[];
  categoryIds: string[];
  galleryImages: unknown[];
  cancellationPolicy: string;
  seoTitle: string;
  seoDescription: string;
  dietOptions: string[];
  bestSeasons: string[];
}

export interface Completeness {
  items: CompletenessItem[];
  /** 0 to 100 over everything except optional items. */
  percent: number;
}

export function trekCompleteness(draft: CompletenessInput): Completeness {
  const has = (text: string) => text.trim() !== '';
  const items: CompletenessItem[] = [];
  const add = (
    key: string,
    label: string,
    tab: CompletenessTab,
    level: CompletenessLevel,
    done: boolean,
    focusSelector: string,
  ) => items.push({ key, label, tab, level, done, focusSelector });

  // A new trek cannot be saved without these; an older one only needs them to be published.
  const trailLevel: CompletenessLevel = draft.isNew ? 'save' : 'publish';
  // Rows left completely blank are not saved, so they do not count as days.
  const days = draft.itinerary
    .map((day, index) => ({ ...day, index }))
    .filter((d) => has(d.title) || has(d.description) || has(d.altitudeText));
  const dayWithoutAltitude = days.find((d) => !has(d.altitudeText));

  if (draft.isNew) add('slug', 'Page address (slug)', 'basics', 'save', has(draft.slug), '#trip-slug');
  add('title', 'Title', 'basics', 'save', has(draft.title), '#trip-title');
  add('location', 'Location', 'basics', 'save', has(draft.locationSummary), '#trip-location');
  add('duration', 'Duration', 'basics', 'save', has(draft.durationLabel), '#trip-duration');
  add('difficulty', 'Difficulty', 'basics', 'save', has(draft.difficulty), '#trip-difficulty');
  add('cover', 'Cover photo', 'gallery', 'save', has(draft.coverImageUrl), '#trip-cover-url');
  add(
    'weather',
    'Weather location',
    'basics',
    trailLevel,
    has(draft.latitude) && has(draft.longitude),
    has(draft.latitude) ? '#trip-longitude' : '#trip-latitude',
  );
  if (draft.structuredLoaded) {
    add(
      'altitudes',
      'Altitude for every day',
      'itinerary',
      trailLevel,
      days.length > 0 && !dayWithoutAltitude,
      dayWithoutAltitude ? `[data-day-altitude="${dayWithoutAltitude.index}"]` : '[data-add-day]',
    );
  }

  add('max-altitude', 'Highest altitude', 'basics', 'recommended', has(draft.maxAltitudeM), '#trip-max-altitude');
  add('region', 'Region', 'basics', 'recommended', has(draft.region), '#trip-region');
  add('short-description', 'Short description', 'basics', 'recommended', has(draft.shortDescription), '#trip-short-description');
  add('description', 'Full description', 'basics', 'recommended', has(draft.description), '#trip-description');
  add('category', 'Category', 'basics', 'recommended', draft.categoryIds.length > 0, '[data-trip-category]');
  if (draft.structuredLoaded) {
    add('inclusions', 'Inclusions', 'basics', 'recommended', has(draft.inclusionsText), '#trip-inclusions');
    add('exclusions', 'Exclusions', 'basics', 'recommended', has(draft.exclusionsText), '#trip-exclusions');
    add('packing', 'Packing list', 'basics', 'recommended', has(draft.packingText), '#trip-packing');
    add(
      'pickup',
      'Pickup point',
      'basics',
      'recommended',
      draft.pickupPoints.some((p) => has(p.name) && has(p.time)),
      '[aria-label="Pickup 1 name"], [data-add-pickup]',
    );
  }
  add('gallery', 'Gallery photos', 'gallery', 'recommended', draft.galleryImages.length > 0, '#trip-cover-url');

  add('policy', 'Cancellation policy for this trek', 'basics', 'optional', has(draft.cancellationPolicy), '#trip-cancellation');
  add('diet', 'Food options', 'basics', 'optional', draft.dietOptions.length > 0, '#trip-diet-options');
  add('seasons', 'Best seasons', 'basics', 'optional', draft.bestSeasons.length > 0, '#trip-best-seasons');
  add('seo', 'Search title and description', 'basics', 'optional', has(draft.seoTitle) && has(draft.seoDescription), '#trip-seo-title');

  const counted = items.filter((item) => item.level !== 'optional');
  const done = counted.filter((item) => item.done).length;
  // Never show 100% while something is still missing.
  const percent = done === counted.length ? 100 : Math.floor((done / counted.length) * 100);
  return { items, percent };
}
