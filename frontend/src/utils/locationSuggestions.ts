/** Turns a saved place into suggestions for an open, unsaved trek. Nothing here is applied. */
import type { LocationDetail, LocationSummary } from '../types/locations';

export interface SuggestionDraft {
  isNew: boolean;
  title: string;
  slug: string;
  locationSummary: string;
  region: string;
  seoTitle: string;
  maxAltitudeM: string;
  latitude: string;
  longitude: string;
  weatherLocationId: string | null;
}

/** The form fields a suggestion may set. */
export type SuggestionPatch = Partial<Omit<SuggestionDraft, 'isNew'>>;

export type SuggestionState = 'missing' | 'same' | 'different';

export interface TrekSuggestion {
  key: string;
  label: string;
  current: string;
  suggested: string;
  state: SuggestionState;
  source: string;
  patch: SuggestionPatch;
}

export const MAX_SEO_TITLE = 70;

export function slugify(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
    .replace(/-+$/, '');
}

export function placeSource(place: Pick<LocationSummary, 'name' | 'status'>): string {
  return `From ${place.name}, ${place.status === 'VERIFIED' ? 'verified' : 'needs review'}`;
}

function sameText(a: string, b: string): boolean {
  return a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();
}

function sameNumber(a: string, b: number): boolean {
  return a.trim() !== '' && Number(a) === b;
}

/** Best place for the forecast: a linked base camp with coordinates, otherwise the place itself. */
export function weatherPlaceFor(
  place: LocationSummary,
  related: { place: LocationSummary; relation: string }[],
): LocationSummary | null {
  const located = (p: LocationSummary) => p.latitude !== null && p.longitude !== null;
  const camp = related.find((r) => r.relation === 'BASE_CAMP' && located(r.place));
  if (camp) return camp.place;
  return located(place) ? place : null;
}

export function trekSuggestions(
  place: LocationDetail,
  relatedPlaces: LocationSummary[],
  draft: SuggestionDraft,
): TrekSuggestion[] {
  const out: TrekSuggestion[] = [];
  const text = (
    key: keyof SuggestionPatch,
    label: string,
    suggested: string,
    source = placeSource(place),
  ) => {
    if (!suggested) return;
    const current = String(draft[key] ?? '');
    out.push({
      key,
      label,
      current,
      suggested,
      state: !current.trim() ? 'missing' : sameText(current, suggested) ? 'same' : 'different',
      source,
      patch: { [key]: suggested },
    });
  };

  if (draft.isNew) {
    text('title', 'Title', place.name);
    text('slug', 'Page address (slug)', slugify(place.name));
  }
  const area = [...(place.districts ?? []), place.state ?? ''].filter(
    (part) => part && !sameText(part, place.name),
  );
  text('locationSummary', 'Location', [place.name, ...area].join(', '));
  text('region', 'Region', (place.region ?? '').slice(0, 80));
  const seo = [place.name, place.state].filter(Boolean).join(', ');
  text('seoTitle', 'Search title', seo.length <= MAX_SEO_TITLE ? seo : place.name.slice(0, MAX_SEO_TITLE));

  const byId = new Map(relatedPlaces.map((p) => [p.id, p]));
  const related = place.related
    // An incoming link says what this place is to the other one, not the reverse.
    .filter((r) => r.direction === 'out' && !r.isArchived && byId.has(r.id))
    .map((r) => ({ relation: r.relation as string, place: byId.get(r.id)! }));
  const weather = weatherPlaceFor(place, related);
  if (weather) {
    const lat = weather.latitude!;
    const lon = weather.longitude!;
    const isEmpty = !draft.latitude.trim() && !draft.longitude.trim();
    const isSame = sameNumber(draft.latitude, lat) && sameNumber(draft.longitude, lon);
    out.push({
      key: 'weather',
      label: 'Weather location',
      current: isEmpty ? '' : `${draft.latitude.trim() || '?'}, ${draft.longitude.trim() || '?'}`,
      suggested: `${weather.name} (${lat}, ${lon})`,
      state: isEmpty ? 'missing' : isSame ? 'same' : 'different',
      source: placeSource(weather),
      patch: { latitude: String(lat), longitude: String(lon), weatherLocationId: weather.id },
    });
  }

  // Only a summit or a pass says how high a trek goes; a village or a camp does not.
  const isTop = (p: LocationSummary) =>
    (p.types.includes('PEAK') || p.types.includes('PASS')) && p.elevationM !== null;
  const top = isTop(place)
    ? place
    : related.find((r) => r.relation === 'SUMMIT' && isTop(r.place))?.place;
  if (top) {
    out.push({
      key: 'maxAltitudeM',
      label: 'Highest altitude (m)',
      current: draft.maxAltitudeM.trim(),
      suggested: String(top.elevationM),
      state: !draft.maxAltitudeM.trim()
        ? 'missing'
        : sameNumber(draft.maxAltitudeM, top.elevationM!)
          ? 'same'
          : 'different',
      source: placeSource(top),
      patch: { maxAltitudeM: String(top.elevationM) },
    });
  }
  return out;
}

export function mergePatches(suggestions: TrekSuggestion[]): SuggestionPatch {
  return Object.assign({}, ...suggestions.map((s) => s.patch)) as SuggestionPatch;
}
