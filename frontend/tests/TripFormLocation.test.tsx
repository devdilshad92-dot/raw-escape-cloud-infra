import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminCatalogSection } from '../src/components/admin/AdminCatalogSection';
import type { AdminTrip } from '../src/types/admin';
import type { LocationDetail } from '../src/types/locations';

const ID_PLACE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const ID_NEW = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const BASE_TRIP: AdminTrip = {
  id: 'trip-1',
  slug: 'test-trek',
  title: 'Test Trek',
  locationSummary: 'Original Location',
  durationLabel: '2D/1N',
  difficulty: 'Moderate',
  shortDescription: null,
  description: null,
  basePriceInr: 2500,
  originalPriceInr: null,
  latitude: 10,
  longitude: 76,
  coverImageUrl: 'https://example.com/a.jpg',
  coverImageAlt: 'Test alt',
  itinerary: [{ day: 1, title: 'Walk', description: 'Nice walk', altitudeFt: 1000 }],
  inclusions: [],
  exclusions: [],
  pickupPoints: [],
  packingList: [],
  galleryImages: [],
  categoryIds: [],
  isFeatured: false,
  isPublished: true,
  locationId: ID_PLACE,
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
};

const PLACE_DETAIL: LocationDetail = {
  id: ID_PLACE,
  name: 'Test Peak',
  altNames: [],
  types: ['PEAK'],
  parentId: null,
  parentName: null,
  country: 'Test Country',
  countryCode: 'TC',
  state: 'Test State',
  districts: ['Test District'],
  region: null,
  town: null,
  latitude: 10,
  longitude: 76,
  elevationM: 1500,
  timezone: null,
  description: null,
  source: 'Map',
  sourceReference: null,
  status: 'VERIFIED',
  isPublic: true,
  isArchived: false,
  mapUrl: null,
  missing: [],
  tripCount: 1,
  verifiedAt: '2026-12-01T10:00:00Z',
  verifiedByName: 'Admin',
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  related: [],
  children: [],
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Trek form library place integration', () => {
  it('omits locationId on untouched edit and sends null when cleared', async () => {
    const patches: Array<Record<string, unknown>> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith(`/api/admin/locations/${ID_PLACE}`)) return json(PLACE_DETAIL);
        if (method === 'PATCH' && url.endsWith('/api/admin/trips/trip-1')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          patches.push(body);
          return json({ ...BASE_TRIP, ...body });
        }
        return json({ items: [], total: 0, page: 1, pageSize: 20 });
      }),
    );

    render(
      <AdminCatalogSection
        categories={[]}
        trips={[BASE_TRIP]}
        canManageCategories
        canManageTrips
        canManageLocations
        getToken={async () => 'token'}
        onCategoriesChange={vi.fn()}
        onTripsChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await screen.findByText('Test Peak');

    // Untouched save omits locationId
    fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));
    await waitFor(() => expect(patches.length).toBe(1));
    expect('locationId' in patches[0]).toBe(false);

    // Edit again, clear place -> sends locationId: null and keeps Location text
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await screen.findByText('Test Peak');
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByLabelText('Location')).toHaveValue('Original Location');
    fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));
    await waitFor(() => expect(patches.length).toBe(2));
    expect(patches[1].locationId).toBeNull();
  });

  it('adds a new place from the trek form without submitting or altering the trek draft', async () => {
    const tripCreates: Array<Record<string, unknown>> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.includes('/facets')) return json({ countries: [], states: [], districts: [] });
        if (method === 'POST' && url.endsWith('/api/admin/locations')) {
          const payload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          return json({ ...PLACE_DETAIL, id: ID_NEW, name: String(payload.name) }, 201);
        }
        if (url.endsWith(`/api/admin/locations/${ID_NEW}`)) {
          return json({ ...PLACE_DETAIL, id: ID_NEW, name: 'Fresh Peak' });
        }
        if (method === 'POST' && url.endsWith('/api/admin/trips')) {
          const payload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          tripCreates.push(payload);
          return json({ ...BASE_TRIP, ...payload, id: 'trip-new' }, 201);
        }
        return json({ items: [], total: 0, page: 1, pageSize: 20 });
      }),
    );

    render(
      <AdminCatalogSection
        categories={[]}
        trips={[]}
        canManageCategories
        canManageTrips
        canManageLocations
        getToken={async () => 'token'}
        onCategoriesChange={vi.fn()}
        onTripsChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Add Destination/ }));
    const form = screen.getByRole('form', { name: 'Destination editor' });
    fireEvent.change(within(form).getByLabelText(/^Slug/), { target: { value: 'fresh-trek' } });
    fireEvent.change(within(form).getByLabelText('Title'), { target: { value: 'Fresh Trek' } });
    fireEvent.change(within(form).getByLabelText('Location'), {
      target: { value: 'Keep This Text' },
    });

    fireEvent.click(within(form).getByRole('button', { name: 'Add a new place' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Fresh Peak' } });
    fireEvent.click(within(dialog).getByLabelText('Peak'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save place' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Trek form was NOT submitted and draft stays intact
    expect(tripCreates.length).toBe(0);
    expect(within(form).getByLabelText('Title')).toHaveValue('Fresh Trek');
    expect(within(form).getByLabelText('Location')).toHaveValue('Keep This Text');
    // Suggestions open for review; the checks above show nothing was filled in by itself.
    expect(await screen.findByText('Suggestions from Fresh Peak')).toBeInTheDocument();
  });
});
