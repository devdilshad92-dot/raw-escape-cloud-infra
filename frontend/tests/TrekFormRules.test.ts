import { describe, expect, it } from 'vitest';
import { durationDays, trekAdvice, type TrekAdviceInput } from '../src/utils/trekAdvice';
import { trekCompleteness, type CompletenessInput } from '../src/utils/trekCompleteness';
import {
  mergePatches,
  slugify,
  trekSuggestions,
  type SuggestionDraft,
} from '../src/utils/locationSuggestions';
import type { LocationDetail, LocationSummary } from '../src/types/locations';

const advice = (over: Partial<TrekAdviceInput>) =>
  trekAdvice({
    durationLabel: '',
    maxAltitudeM: null,
    latitude: null,
    longitude: null,
    days: [],
    ...over,
  }).map((a) => a.key);

describe('trekAdvice', () => {
  it('reads the number of days only from clear labels', () => {
    expect(durationDays('3D/2N')).toBe(3);
    expect(durationDays('2 days')).toBe(2);
    expect(durationDays('10 Day trek')).toBe(10);
    expect(durationDays('Weekend')).toBeNull();
    expect(durationDays('6 dinners')).toBeNull();
    expect(durationDays('')).toBeNull();
  });

  it('compares days with the trek maximum and treats 0 as a real altitude', () => {
    const day = (altitudeFt: number | null) => ({ title: 'x', altitudeFt });
    // 3,810 m is 12,500 ft: a rounded match is not a warning.
    expect(advice({ maxAltitudeM: 3810, days: [day(12500)] })).toEqual([]);
    expect(advice({ maxAltitudeM: 3000, days: [day(12500)] })).toEqual(['day-1-above-max']);
    expect(advice({ maxAltitudeM: 0, days: [day(50)] })).toEqual(['day-1-above-max']);
    expect(advice({ maxAltitudeM: 500, days: [day(0)] })).toEqual(['max-above-days']);
    // A day without an altitude means the highest day is not known yet.
    expect(advice({ maxAltitudeM: 500, days: [day(0), day(null)] })).toEqual([]);
  });

  it('flags duration, places, meals and missing titles', () => {
    expect(advice({ durationLabel: '3D/2N', days: [{ title: 'a' }] })).toEqual(['duration']);
    expect(
      advice({
        days: [
          {
            title: ' ',
            altitudeFt: 3281,
            meals: ['No meals', 'Dinner'],
            highestPoint: { name: 'Top', elevationM: 1200 },
            waypoints: [{ name: 'Ridge', elevationM: 1100 }, { name: 'Camp' }],
          },
        ],
      }),
    ).toEqual(['day-1-title', 'day-1-highest-point', 'day-1-waypoint', 'day-1-meals']);
  });

  it('flags a far weather point and unverified places once', () => {
    const place = { name: 'Test Peak', status: 'REVIEW' as const, latitude: 10, longitude: 76 };
    expect(advice({ latitude: 10.5, longitude: 76, place, weatherPlace: place })).toEqual([
      'unverified-Test Peak',
    ]);
    expect(
      advice({ latitude: 12, longitude: 76, place: { ...place, status: 'VERIFIED' } }),
    ).toEqual(['weather-far']);
  });
});

const blank: CompletenessInput = {
  isNew: true,
  slug: '',
  title: '',
  locationSummary: '',
  durationLabel: '',
  difficulty: '',
  coverImageUrl: '',
  latitude: '',
  longitude: '',
  itinerary: [{ title: '', description: '', altitudeText: '' }],
  structuredLoaded: true,
  region: '',
  maxAltitudeM: '',
  shortDescription: '',
  description: '',
  inclusionsText: '',
  exclusionsText: '',
  packingText: '',
  pickupPoints: [{ name: '', time: '' }],
  categoryIds: [],
  galleryImages: [],
  cancellationPolicy: '',
  seoTitle: '',
  seoDescription: '',
  dietOptions: [],
  bestSeasons: [],
};

const full: CompletenessInput = {
  ...blank,
  slug: 'a',
  title: 'a',
  locationSummary: 'a',
  durationLabel: '1D',
  difficulty: 'Easy',
  coverImageUrl: 'a',
  latitude: '0',
  longitude: '0',
  itinerary: [{ title: 'a', description: '', altitudeText: '0' }, ...blank.itinerary],
  region: 'a',
  maxAltitudeM: '0',
  shortDescription: 'a',
  description: 'a',
  inclusionsText: 'a',
  exclusionsText: 'a',
  packingText: 'a',
  pickupPoints: [{ name: 'a', time: '6' }],
  categoryIds: ['c'],
  galleryImages: [{}],
};

describe('trekCompleteness', () => {
  it('starts at 0 and reaches 100 without optional items or blank rows', () => {
    expect(trekCompleteness(blank).percent).toBe(0);
    expect(trekCompleteness(full).percent).toBe(100);
  });

  it('needs an altitude for each day and points at the right row', () => {
    const { items, percent } = trekCompleteness({
      ...full,
      itinerary: [...full.itinerary.slice(0, 1), { title: 'b', description: '', altitudeText: '' }],
    });
    const item = items.find((i) => i.key === 'altitudes');
    expect(item).toMatchObject({ done: false, level: 'save', focusSelector: '[data-day-altitude="1"]' });
    expect(percent).toBeLessThan(100);
  });

  it('only asks an existing trek for trail details before publishing', () => {
    const { items } = trekCompleteness({ ...blank, isNew: false });
    expect(items.find((i) => i.key === 'weather')?.level).toBe('publish');
    expect(items.some((i) => i.key === 'slug')).toBe(false);
  });

  it('does not judge an itinerary that could not be loaded', () => {
    const { items } = trekCompleteness({ ...blank, structuredLoaded: false });
    expect(items.some((i) => ['altitudes', 'inclusions', 'pickup'].includes(i.key))).toBe(false);
  });
});

const summary = (over: Partial<LocationSummary>): LocationSummary => ({
  id: 'p1',
  name: 'Test Peak',
  altNames: [],
  types: ['PEAK'],
  parentId: null,
  parentName: null,
  country: 'Testland',
  countryCode: null,
  state: 'Test State',
  districts: ['Test District'],
  region: null,
  town: null,
  latitude: 10,
  longitude: 76,
  elevationM: 0,
  timezone: null,
  status: 'VERIFIED',
  isPublic: true,
  isArchived: false,
  mapUrl: null,
  missing: [],
  tripCount: 0,
  updatedAt: '',
  ...over,
});
const detail = (over: Partial<LocationDetail>): LocationDetail => ({
  ...summary({}),
  description: null,
  source: null,
  sourceReference: null,
  verifiedAt: null,
  verifiedByName: null,
  createdAt: '',
  related: [],
  children: [],
  ...over,
});
const emptyDraft: SuggestionDraft = {
  isNew: true,
  title: '',
  slug: '',
  locationSummary: '',
  region: '',
  seoTitle: '',
  maxAltitudeM: '',
  latitude: '',
  longitude: '',
  weatherLocationId: null,
};

describe('trekSuggestions', () => {
  it('suggests only what the place really has', () => {
    const rows = trekSuggestions(detail({}), [], emptyDraft);
    expect(Object.fromEntries(rows.map((r) => [r.key, r.suggested]))).toEqual({
      title: 'Test Peak',
      slug: 'test-peak',
      locationSummary: 'Test Peak, Test District, Test State',
      seoTitle: 'Test Peak, Test State',
      weather: 'Test Peak (10, 76)',
      maxAltitudeM: '0',
    });
    expect(rows.every((r) => r.state === 'missing')).toBe(true);
  });

  it('never suggests a title or address for an existing trek', () => {
    const keys = trekSuggestions(detail({}), [], { ...emptyDraft, isNew: false }).map((r) => r.key);
    expect(keys).not.toContain('title');
    expect(keys).not.toContain('slug');
  });

  it('keeps typed values apart from empty ones, with 0 as a value', () => {
    const rows = trekSuggestions(detail({ elevationM: 900 }), [], {
      ...emptyDraft,
      title: 'test  peak',
      maxAltitudeM: '0',
      latitude: '10.0',
      longitude: '76',
    });
    const state = Object.fromEntries(rows.map((r) => [r.key, r.state]));
    expect(state).toMatchObject({ title: 'same', maxAltitudeM: 'different', weather: 'same' });
  });

  it('prefers a linked base camp for weather and never uses its height as the maximum', () => {
    const camp = summary({ id: 'c', name: 'Camp', types: ['BASE_CAMP'], latitude: 11, longitude: 77, elevationM: 5 });
    const rows = trekSuggestions(
      detail({
        types: ['DESTINATION'],
        related: [{ id: 'c', name: 'Camp', types: ['BASE_CAMP'], relation: 'BASE_CAMP', direction: 'out', isArchived: false }],
      }),
      [camp],
      emptyDraft,
    );
    expect(mergePatches(rows.filter((r) => r.key === 'weather'))).toEqual({
      latitude: '11',
      longitude: '77',
      weatherLocationId: 'c',
    });
    expect(rows.some((r) => r.key === 'maxAltitudeM')).toBe(false);
  });

  it('makes plain slugs', () => {
    expect(slugify('  Kedār Kantha (Winter) ')).toBe('kedar-kantha-winter');
  });
});
