import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminLocationsSection } from '../src/components/admin/locations/AdminLocationsSection';
import type { LocationDetail, LocationSummary } from '../src/types/locations';

const ID_PEAK = '11111111-1111-4111-8111-111111111111';
const ID_SEA = '22222222-2222-4222-8222-222222222222';
const ID_DUP = '33333333-3333-4333-8333-333333333333';
const ADMIN_ID = 'admin-test-1';
const STORAGE_KEY = `raw_escape_location_shortcuts_${ADMIN_ID}`;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeSummary(overrides: Partial<LocationSummary> = {}): LocationSummary {
  return {
    id: ID_PEAK,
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
    latitude: 10.5,
    longitude: 76.2,
    elevationM: 1200,
    timezone: null,
    status: 'REVIEW',
    isPublic: false,
    isArchived: false,
    mapUrl: 'https://www.google.com/maps/search/?api=1&query=10.5,76.2',
    missing: ['source'],
    tripCount: 2,
    updatedAt: '2026-12-01T10:00:00Z',
    ...overrides,
  };
}

function makeDetail(overrides: Partial<LocationDetail> = {}): LocationDetail {
  return {
    ...makeSummary(overrides),
    description: null,
    source: null,
    sourceReference: null,
    verifiedAt: null,
    verifiedByName: null,
    createdAt: '2026-12-01T10:00:00Z',
    related: [],
    children: [],
    ...overrides,
  };
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AdminLocationsSection', () => {
  it('renders places, displays 0 elevation, and handles error + retry', async () => {
    let calls = 0;
    const seaPlace = makeSummary({
      id: ID_SEA,
      name: 'Test Beach',
      types: ['BEACH'],
      elevationM: 0,
      latitude: 0,
      longitude: 0,
      missing: [],
      tripCount: 0,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/facets')) {
          return json({ countries: ['Test Country'], states: ['Test State'], districts: ['Test District'] });
        }
        calls += 1;
        if (calls === 1) {
          return json({ error: { code: 'server_error', message: 'Temporary failure.' } }, 500);
        }
        return json({ items: [seaPlace], total: 1, page: 1, pageSize: 25 });
      }),
    );

    render(
      <AdminLocationsSection
        adminId={ADMIN_ID}
        getToken={async () => 'token'}
        canManage
        canVerify
      />,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('Temporary failure.');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('Test Beach')).toBeInTheDocument();
    expect(screen.getByText('0 m')).toBeInTheDocument();
    expect(screen.getByText('Nothing missing')).toBeInTheDocument();
  });

  it('clears lower cascading filters when upper filter changes', async () => {
    const requestedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.includes('/facets')) {
          return json({
            countries: ['Country A', 'Country B'],
            states: ['State A'],
            districts: ['District A'],
          });
        }
        return json({ items: [makeSummary()], total: 1, page: 1, pageSize: 25 });
      }),
    );

    render(
      <AdminLocationsSection
        adminId={ADMIN_ID}
        getToken={async () => 'token'}
        canManage
        canVerify
      />,
    );

    await screen.findByText('Test Peak');
    const countrySelect = screen.getByLabelText('Country');
    const stateSelect = screen.getByLabelText('State');
    const districtSelect = screen.getByLabelText('District');

    fireEvent.change(countrySelect, { target: { value: 'Country A' } });
    fireEvent.change(stateSelect, { target: { value: 'State A' } });
    fireEvent.change(districtSelect, { target: { value: 'District A' } });

    expect(stateSelect).toHaveValue('State A');
    expect(districtSelect).toHaveValue('District A');

    fireEvent.change(countrySelect, { target: { value: 'Country B' } });
    expect(stateSelect).toHaveValue('');
    expect(districtSelect).toHaveValue('');
  });

  it('stores favourites as ids only in localStorage', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/facets')) return json({ countries: [], states: [], districts: [] });
        return json({ items: [makeSummary()], total: 1, page: 1, pageSize: 25 });
      }),
    );

    render(
      <AdminLocationsSection
        adminId={ADMIN_ID}
        getToken={async () => 'token'}
        canManage
        canVerify
      />,
    );

    const starBtn = await screen.findByRole('button', { name: 'Add Test Peak to favourites' });
    expect(starBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(starBtn);
    expect(
      screen.getByRole('button', { name: 'Remove Test Peak from favourites' }),
    ).toHaveAttribute('aria-pressed', 'true');

    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}');
    expect(stored).toEqual({ favourites: [ID_PEAK], recents: [] });
  });

  it('hides Verify for ops and disables Verify without source for super admin', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/facets')) return json({ countries: [], states: [], districts: [] });
        if (url.endsWith(`/api/admin/locations/${ID_PEAK}/usage`)) return json({ trips: [] });
        if (url.endsWith(`/api/admin/locations/${ID_PEAK}`)) {
          return json(makeDetail({ source: null, tripCount: 2 }));
        }
        return json({ items: [makeSummary({ tripCount: 2 })], total: 1, page: 1, pageSize: 25 });
      }),
    );

    const { rerender } = render(
      <AdminLocationsSection
        adminId={ADMIN_ID}
        getToken={async () => 'token'}
        canManage
        canVerify={false}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Test Peak' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('button', { name: 'Archive' });
    expect(within(dialog).queryByRole('button', { name: 'Verify' })).toBeNull();

    // Archive inline confirm shows trip count impact
    fireEvent.click(within(dialog).getByRole('button', { name: 'Archive' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      '2 treks use this place. They keep it and nothing on them changes.',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    // Re-render as super admin with canVerify=true
    rerender(
      <AdminLocationsSection
        adminId={ADMIN_ID}
        getToken={async () => 'token'}
        canManage
        canVerify
      />,
    );

    const verifyBtn = await within(dialog).findByRole('button', { name: 'Verify' });
    expect(verifyBtn).toBeDisabled();
    expect(within(dialog).getByText('Add a source before verifying.')).toBeInTheDocument();
  });

  it('shows duplicate warning, resends with confirmDuplicate: true on Save anyway, and prompts on unsaved close', async () => {
    const postPayloads: Array<Record<string, unknown>> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.includes('/facets')) return json({ countries: [], states: [], districts: [] });
        if (url.includes('/duplicates')) {
          return json([
            {
              id: ID_DUP,
              name: 'Test Peak Old',
              state: 'Test State',
              districts: ['Test District'],
              distanceM: 120,
              reason: 'nearby',
              isArchived: false,
            },
          ]);
        }
        if (method === 'POST' && url.endsWith('/api/admin/locations')) {
          const payload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          postPayloads.push(payload);
          if (!payload.confirmDuplicate) {
            return json(
              {
                error: {
                  code: 'possible_duplicate',
                  message: 'A similar place already exists. Check it before saving.',
                },
              },
              409,
            );
          }
          return json(makeDetail({ id: ID_PEAK, name: String(payload.name) }), 201);
        }
        if (url.endsWith(`/api/admin/locations/${ID_PEAK}/usage`)) return json({ trips: [] });
        return json({ items: [], total: 0, page: 1, pageSize: 25 });
      }),
    );

    render(
      <AdminLocationsSection
        adminId={ADMIN_ID}
        getToken={async () => 'token'}
        canManage
        canVerify
      />,
    );

    expect(
      await screen.findByText('No places yet. Add the first place you trek to.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add place' }));
    const dialog = await screen.findByRole('dialog');

    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Test Peak' } });
    fireEvent.click(within(dialog).getByLabelText('Peak'));

    // Unsaved changes prompt on Cancel
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(within(dialog).getByText('Discard your changes?')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep editing' }));

    // Submit triggers 409 possible_duplicate
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save place' }));
    expect(await within(dialog).findByText('Test Peak Old')).toBeInTheDocument();
    expect(within(dialog).getByText(/120 m away/)).toBeInTheDocument();

    // Save anyway resends with confirmDuplicate: true
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => expect(postPayloads.length).toBe(2));
    expect(postPayloads[0].confirmDuplicate).toBe(false);
    expect(postPayloads[1].confirmDuplicate).toBe(true);
  });
});
