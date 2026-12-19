/**
 * Applying a template or another trek to the open form, one section at a time.
 * Everything here works on the unsaved draft; nothing is sent to the server.
 */
import type { AdminTrip } from '../types/admin';
import type { TrekTemplateContent } from '../types/trekTemplates';
import { DEFAULT_BROCHURE_SECTIONS } from './brochureCustomizer';
import { createEmptyItineraryDay, isDayEmpty, toItineraryDrafts } from './elevationProfile';
import { packingListToText } from './packingList';
import { EMPTY_TRIP_DRAFT, newTripDraft, tripToDraft, type TripDraftState } from './tripDraft';
import { vibeBadgesToText } from './vibeBadges';

export type SectionChoice = 'replace' | 'keep' | 'append';

export interface SectionOffer {
  key: string;
  label: string;
  /** Short text of what the form holds now; empty when there is nothing to lose. */
  current: string;
  next: string;
  patch: Partial<TripDraftState>;
  canAppend?: boolean;
  defaultOn: boolean;
}

function short(text: string): string {
  const flat = text.trim().replace(/\s*\n\s*/g, ', ');
  return flat.length > 120 ? `${flat.slice(0, 117)}…` : flat;
}

function count(n: number, one: string, many = `${one}s`): string {
  return n === 0 ? '' : `${n} ${n === 1 ? one : many}`;
}

/** Text a new trek starts with was not typed by anyone, so it is not something to lose. */
function typed(draft: TripDraftState, key: 'durationLabel' | 'difficulty' | 'basePriceInr'): string {
  const value = draft[key].trim();
  return !draft.editingTripId && value === EMPTY_TRIP_DRAFT[key] ? '' : value;
}

function realDays(draft: TripDraftState) {
  return draft.itinerary.filter((day) => !isDayEmpty(day));
}

function lineCount(text: string): string {
  return count(text.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).length, 'item');
}

export function templateOffers(
  content: TrekTemplateContent,
  draft: TripDraftState,
): SectionOffer[] {
  const offers: SectionOffer[] = [];
  const add = (
    key: string,
    label: string,
    current: string,
    next: string,
    patch: Partial<TripDraftState>,
    canAppend = false,
  ) => offers.push({ key, label, current, next, patch, canAppend, defaultOn: current === '' });

  if (content.durationLabel) {
    add('durationLabel', 'Duration', typed(draft, 'durationLabel'), content.durationLabel, {
      durationLabel: content.durationLabel,
    });
  }
  if (content.difficulty) {
    add('difficulty', 'Difficulty', typed(draft, 'difficulty'), content.difficulty, {
      difficulty: content.difficulty,
    });
  }
  if (content.itinerary?.length) {
    const days = toItineraryDrafts(
      content.itinerary.map((day, index) => ({ ...day, day: index + 1, altitudeFt: null, distanceKm: null })),
    );
    add(
      'itinerary',
      'Itinerary days',
      count(realDays(draft).length, 'day'),
      `${count(days.length, 'day')}: ${short(content.itinerary.map((d) => d.title).join(', '))}`,
      { itinerary: days, structuredLoaded: true },
      true,
    );
  }
  const lines = (key: 'inclusions' | 'exclusions', field: 'inclusionsText' | 'exclusionsText', label: string) => {
    const items = content[key];
    if (!items?.length) return;
    add(key, label, short(draft[field]), short(items.join('\n')), {
      [field]: items.join('\n'),
      structuredLoaded: true,
    });
  };
  lines('inclusions', 'inclusionsText', 'Inclusions');
  lines('exclusions', 'exclusionsText', 'Exclusions');
  if (content.packingList?.length) {
    const text = packingListToText(content.packingList);
    add('packingList', 'Packing list', lineCount(draft.packingText), lineCount(text), {
      packingText: text,
      structuredLoaded: true,
    });
  }
  if (content.dietOptions?.length) {
    add('dietOptions', 'Food options', draft.dietOptions.join(', '), content.dietOptions.join(', '), {
      dietOptions: [...content.dietOptions],
    });
  }
  if (content.bestSeasons?.length) {
    add('bestSeasons', 'Best seasons', draft.bestSeasons.join(', '), content.bestSeasons.join(', '), {
      bestSeasons: [...content.bestSeasons],
    });
  }
  if (content.vibeBadges?.length) {
    const text = vibeBadgesToText(content.vibeBadges);
    add('vibeBadges', 'Vibe badges', short(draft.vibeBadgesText), text, { vibeBadgesText: text });
  }
  if (content.brochureSections) {
    const sections = { ...DEFAULT_BROCHURE_SECTIONS, ...content.brochureSections };
    const on = (map: object) => `${Object.values(map).filter(Boolean).length} sections shown`;
    const changed =
      JSON.stringify(draft.brochure.sections) !== JSON.stringify(DEFAULT_BROCHURE_SECTIONS);
    add('brochureSections', 'Brochure sections', changed ? on(draft.brochure.sections) : '', on(sections), {
      brochure: { ...draft.brochure, sections },
    });
  }
  return offers;
}

/** Copied rows become new ones, so past bookings keep pointing at the original trek's rows. */
function withoutId<T extends { id?: string }>(row: T): T {
  const copy = { ...row };
  delete copy.id;
  return copy;
}

/**
 * Sections of a saved trek offered to a NEW trek. Dates, the featured flag, seasonal notices and
 * anything about bookings, batches or reviews are never offered.
 */
export function copyTrekOffers(trip: AdminTrip, draft: TripDraftState): SectionOffer[] {
  const from = tripToDraft(trip);
  const offers: SectionOffer[] = [];
  const add = (
    key: string,
    label: string,
    current: string,
    next: string,
    fields: (keyof TripDraftState)[],
    extra: { patch?: Partial<TripDraftState>; canAppend?: boolean; defaultOn?: boolean } = {},
  ) => {
    if (!next) return;
    const patch = Object.fromEntries(fields.map((field) => [field, from[field]]));
    offers.push({
      key,
      label,
      current,
      next,
      patch: { ...patch, ...extra.patch },
      canAppend: extra.canAppend,
      defaultOn: extra.defaultOn ?? current === '',
    });
  };
  const loaded = { structuredLoaded: true };

  add(
    'basics',
    'Basics and description',
    short(draft.title || draft.locationSummary || draft.shortDescription || draft.description),
    short([from.title, from.locationSummary, from.durationLabel, from.difficulty].join(', ')),
    [
      'locationSummary',
      'locationId',
      'durationLabel',
      'difficulty',
      'region',
      'vibeBadgesText',
      'maxAltitudeM',
      'shortDescription',
      'description',
      'malayalamSummary',
      'categoryIds',
      'requiresPermit',
      'travelNotes',
    ],
    { patch: { title: `Copy of ${trip.title}`.slice(0, 200) } },
  );
  add(
    'weather',
    'Weather place',
    draft.latitude || draft.longitude ? `${draft.latitude}, ${draft.longitude}` : '',
    from.latitude && from.longitude ? `${from.latitude}, ${from.longitude}` : '',
    ['latitude', 'longitude', 'weatherLocationId', 'weatherLocationLabel'],
  );
  if (from.structuredLoaded) {
    add(
      'itinerary',
      'Itinerary days with altitudes and places',
      count(realDays(draft).length, 'day'),
      count(from.itinerary.length, 'day'),
      ['itinerary'],
      { patch: loaded, canAppend: true },
    );
    add(
      'inclusions',
      'Inclusions and exclusions',
      short([draft.inclusionsText, draft.exclusionsText].filter((t) => t.trim()).join('\n')),
      short([from.inclusionsText, from.exclusionsText].filter((t) => t.trim()).join('\n')),
      ['inclusionsText', 'exclusionsText'],
      { patch: loaded },
    );
    add(
      'pickup',
      'Pickup points and reporting time',
      count(draft.pickupPoints.filter((p) => p.name.trim()).length, 'pickup point'),
      count(from.pickupPoints.length, 'pickup point') || from.reportingTimeLabel,
      ['pickupPoints', 'reportingTimeLabel'],
      { patch: loaded },
    );
    add('packing', 'Packing list', lineCount(draft.packingText), lineCount(from.packingText), ['packingText'], {
      patch: loaded,
    });
  }
  add(
    'gear',
    'Rental gear',
    count(draft.gearItems.length, 'item'),
    count(from.gearItems.length, 'item'),
    [],
    { patch: { gearItems: from.gearItems.map(withoutId) } },
  );
  add(
    'prices',
    'Packages and prices',
    [typed(draft, 'basePriceInr') && `₹${draft.basePriceInr}`, count(draft.packages.length, 'package')]
      .filter(Boolean)
      .join(', '),
    [`₹${from.basePriceInr}`, count(from.packages.length, 'package')].filter(Boolean).join(', '),
    [
      'basePriceInr',
      'originalPriceInr',
      'groupDiscountMinSeats',
      'groupDiscountPercent',
      'groupDiscountLabel',
      'advanceAmountInr',
    ],
    { patch: { packages: from.packages.map(withoutId) } },
  );
  add(
    'gallery',
    'Cover photo and gallery',
    draft.coverImageUrl ? 'Cover photo set' : count(draft.galleryImages.length, 'photo'),
    [from.coverImageUrl && 'Cover photo', count(from.galleryImages.length, 'photo')].filter(Boolean).join(', '),
    ['coverImageUrl', 'coverImageAlt', 'galleryImages'],
  );
  add(
    'food',
    'Food options and best seasons',
    [...draft.dietOptions, ...draft.bestSeasons].join(', '),
    [...from.dietOptions, ...from.bestSeasons].join(', '),
    ['dietOptions', 'bestSeasons'],
  );
  add('policy', 'Cancellation policy', short(draft.cancellationPolicy), short(from.cancellationPolicy), [
    'cancellationPolicy',
  ]);
  add('brochure', 'Brochure design', '', 'Theme, cover, highlights and hotels', ['brochure']);
  add(
    'seo',
    'Search title, description and image',
    short([draft.seoTitle, draft.seoDescription].filter(Boolean).join(' ')),
    short([from.seoTitle, from.seoDescription].filter(Boolean).join(' ')),
    ['seoTitle', 'seoDescription', 'seoImageUrl'],
    { defaultOn: false },
  );
  return offers;
}

export function applyOffers(
  draft: TripDraftState,
  offers: SectionOffer[],
  choices: Record<string, SectionChoice>,
): TripDraftState {
  let next = draft;
  for (const offer of offers) {
    const choice = choices[offer.key] ?? 'keep';
    if (choice === 'keep') continue;
    const patch = { ...offer.patch };
    if (choice === 'append' && patch.itinerary) {
      patch.itinerary = [...realDays(next), ...patch.itinerary];
    }
    next = { ...next, ...patch };
  }
  if (next.itinerary.length === 0) next = { ...next, itinerary: [createEmptyItineraryDay()] };
  return next;
}

/** The copied trek is always a draft with its own address, whatever the original was. */
export function applyTrekCopy(
  draft: TripDraftState,
  offers: SectionOffer[],
  choices: Record<string, SectionChoice>,
): TripDraftState {
  const fresh = newTripDraft();
  return {
    ...applyOffers(draft, offers, choices),
    editingTripId: null,
    slug: draft.slug,
    isPublished: false,
    isFeatured: false,
    publishAt: fresh.publishAt,
    unpublishAt: fresh.unpublishAt,
    seoNoindex: fresh.seoNoindex,
  };
}
