import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminCatalogSection } from '../src/components/admin/AdminCatalogSection';
import type { AdminTrip } from '../src/types/admin';
import type { LocationDetail } from '../src/types/locations';
import { leaveEditor } from '../src/utils/leaveGuard';
import { applyOffers, applyTrekCopy, copyTrekOffers, templateOffers } from '../src/utils/trekSections';
import { newTripDraft, sameDraft, tripToDraft } from '../src/utils/tripDraft';

const TRIP = {
  id: 'trip-1',
  slug: 'old-trek',
  title: 'Old Trek',
  locationSummary: 'Somewhere',
  durationLabel: '1D',
  difficulty: 'Easy',
  basePriceInr: 1500,
  coverImageUrl: '/media/cover.jpg',
  coverImageAlt: 'Cover',
  shortDescription: 'Short',
  description: 'Long',
  latitude: 10,
  longitude: 76,
  maxAltitudeM: 305,
  categoryIds: ['c1'],
  itinerary: [{ day: 1, title: 'Walk', description: 'Up', altitudeFt: 1000, distanceKm: 5, stay: null, meals: ['Lunch'] }],
  inclusions: ['Guide'],
  exclusions: ['Bus'],
  pickupPoints: [{ name: 'Station', time: '6 AM', location: null }],
  packingList: [],
  packages: [{ id: 'pkg-1', name: 'Standard', priceInr: 1500 }],
  gearItems: [{ id: 'gear-1', name: 'Poles', rentPriceInr: 100, buyPriceInr: null }],
  galleryImages: [],
  isFeatured: true,
  isPublished: true,
  publishAt: '2026-12-01T00:00:00Z',
  unpublishAt: null,
  seoTitle: 'Old SEO',
  createdAt: '',
  updatedAt: '',
} as unknown as AdminTrip;

const PLACE: LocationDetail = {
  id: 'place-1',
  name: 'Test Peak',
  altNames: [],
  types: ['PEAK'],
  parentId: null,
  parentName: null,
  country: null,
  countryCode: null,
  state: 'Test State',
  districts: [],
  region: null,
  town: null,
  latitude: 11.5,
  longitude: 77.5,
  elevationM: 305,
  timezone: null,
  status: 'REVIEW',
  isPublic: false,
  isArchived: false,
  mapUrl: null,
  missing: [],
  tripCount: 0,
  updatedAt: '',
  description: null,
  source: null,
  sourceReference: null,
  verifiedAt: null,
  verifiedByName: null,
  createdAt: '',
  related: [],
  children: [],
};

const TEMPLATE = {
  id: 't1',
  name: 'Weekend',
  description: null,
  sections: ['itinerary', 'inclusions'],
  dayCount: 1,
  isArchived: false,
  updatedAt: '',
  createdAt: '',
  content: { itinerary: [{ title: 'Base walk', description: '' }], inclusions: ['Tent'] },
};

let writes: { method: string; url: string; body: Record<string, unknown> }[];

beforeEach(() => {
  writes = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (method !== 'GET') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        writes.push({ method, url, body });
        return json({ ...TRIP, ...body });
      }
      if (url.includes('/trek-templates/t1')) return json(TEMPLATE);
      if (url.includes('/trek-templates')) return json([TEMPLATE]);
      if (url.includes('/locations/place-1')) return json(PLACE);
      if (url.includes('/locations?') && url.includes('ids=')) return json({ items: [PLACE], total: 1, page: 1, pageSize: 1 });
      if (url.includes('/weather/preview')) return json({ available: false, current: null, daily: [], fetchedAt: null });
      return json({ items: [], total: 0, page: 1, pageSize: 20 });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(trip: AdminTrip = TRIP, adminId?: string) {
  return render(
    <AdminCatalogSection
      categories={[]}
      trips={[trip]}
      canManageCategories
      canManageTrips
      adminId={adminId}
      getToken={async () => 'token'}
      onCategoriesChange={vi.fn()}
      onTripsChange={vi.fn()}
    />,
  );
}
const title = () => screen.getByLabelText('Title');
/** Help buttons repeat field names, so these fields are found by id. */
const field = (id: string) => document.getElementById(id) as HTMLInputElement;

describe('copying and templates', () => {
  it('copies a trek as an unpublished draft without ids, address, dates or the featured flag', () => {
    const draft = newTripDraft();
    const offers = copyTrekOffers(TRIP, draft);
    expect(offers.find((o) => o.key === 'seo')?.defaultOn).toBe(false);
    const all = Object.fromEntries(offers.map((o) => [o.key, 'replace' as const]));
    const copy = applyTrekCopy(draft, offers, all);
    expect(copy).toMatchObject({
      editingTripId: null,
      slug: '',
      title: 'Copy of Old Trek',
      isPublished: false,
      isFeatured: false,
      publishAt: '',
    });
    expect(copy.packages[0]).toMatchObject({ name: 'Standard' });
    expect('id' in copy.packages[0]).toBe(false);
    expect('id' in copy.gearItems[0]).toBe(false);
    expect(copy.itinerary[0].altitudeText).toBe('1000');
  });

  it('keeps filled sections unless asked, and can add template days after mine', () => {
    const draft = tripToDraft(TRIP);
    const offers = templateOffers(TEMPLATE.content, draft);
    expect(offers.map((o) => [o.key, o.defaultOn])).toEqual([
      ['itinerary', false],
      ['inclusions', false],
    ]);
    const next = applyOffers(draft, offers, { itinerary: 'append', inclusions: 'keep' });
    expect(next.itinerary.map((d) => [d.title, d.altitudeText])).toEqual([
      ['Walk', '1000'],
      ['Base walk', ''],
    ]);
    expect(next.inclusionsText).toBe('Guide');
  });

  it('does not count default text on a new trek as something to lose', () => {
    const offers = templateOffers({ durationLabel: '4D/3N', difficulty: 'Hard' }, newTripDraft());
    expect(offers.every((o) => o.defaultOn)).toBe(true);
  });

  it('opens a template as a new unsaved trek', async () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Templates' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use Weekend' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Fill 2 sections' }));
    expect(screen.getByText('New Destination')).toBeInTheDocument();
    expect(field('trip-inclusions')).toHaveValue('Tent');
    expect(writes).toEqual([]);
  });
});

describe('suggestions and weather place', () => {
  it('fills only empty fields, and undo brings back what was there', async () => {
    open({ ...TRIP, locationId: 'place-1', maxAltitudeM: null } as AdminTrip);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Suggestions from this place' }));
    await screen.findByText('Suggestions from Test Peak');
    expect(screen.queryByRole('checkbox', { name: 'Use suggested Title' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Use suggested Location' })).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Fill empty fields' }));
    const altitude = field('trip-max-altitude');
    expect(altitude).toHaveValue('305');
    expect(screen.getByLabelText('Location')).toHaveValue('Somewhere');
    fireEvent.click(screen.getByRole('button', { name: 'Undo Highest altitude (m)' }));
    expect(altitude).toHaveValue('');
    expect(writes).toEqual([]);
  });

  it('asks before replacing coordinates, then unlinks when they are typed by hand', async () => {
    open({ ...TRIP, locationId: 'place-1' } as AdminTrip);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(await screen.findByRole('button', { name: "Same as the trek's place" }));
    expect(field('trip-latitude')).toHaveValue('10');
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(field('trip-latitude')).toHaveValue('11.5');
    expect(await screen.findByText(/its name stays hidden/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toMatchObject({ latitude: 11.5, weatherLocationId: 'place-1' });
    expect('weatherLocationLabel' in writes[0].body).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(await screen.findByRole('button', { name: "Same as the trek's place" }));
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    fireEvent.change(field('trip-longitude'), { target: { value: '70' } });
    expect(screen.getByText(/no longer linked/)).toBeInTheDocument();
  });
});

describe('unsaved changes', () => {
  it('does not treat opening a trek as a change', () => {
    expect(sameDraft(tripToDraft(TRIP), tripToDraft(TRIP))).toBe(true);
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
  });

  it('warns on Discard and on leaving the tab or page', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(title(), { target: { value: 'Changed' } });

    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);

    const go = vi.fn();
    act(() => leaveEditor(go));
    const dialog = screen.getByRole('dialog', { name: 'Leave without saving?' });
    fireEvent.click(within(dialog).getByText('Keep editing'));
    expect(go).not.toHaveBeenCalled();
    expect(title()).toHaveValue('Changed');

    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    fireEvent.click(screen.getByRole('button', { name: 'Leave without saving' }));
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    act(() => leaveEditor(go));
    expect(go).toHaveBeenCalledTimes(1);
  });

  it('offers work back when the browser Back button closed the form', () => {
    const first = open(TRIP, 'admin-1');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(title(), { target: { value: 'Half done' } });
    first.unmount();

    open(TRIP, 'admin-2');
    expect(screen.queryByRole('button', { name: 'Continue editing' })).toBeNull();
    cleanup();

    open(TRIP, 'admin-1');
    fireEvent.click(screen.getByRole('button', { name: 'Continue editing' }));
    expect(title()).toHaveValue('Half done');
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.getByRole('dialog', { name: 'Leave without saving?' })).toBeInTheDocument();
  });

  it('shows what is missing and takes me to it', async () => {
    open({ ...TRIP, region: null } as AdminTrip);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const progress = screen.getByRole('region', { name: 'Trek progress' });
    fireEvent.click(within(progress).getByRole('button', { name: 'Show' }));
    fireEvent.click(within(progress).getByRole('button', { name: 'Region' }));
    await waitFor(() => expect(field('trip-region')).toHaveFocus());
  });
});
