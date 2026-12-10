import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminCatalogSection } from '../src/components/admin/AdminCatalogSection';
import { ElevationProfileChart } from '../src/components/destinations/ElevationProfileChart';
import { TrekDetailPage } from '../src/pages/TrekDetailPage';
import type { AdminTrip } from '../src/types/admin';
import type { ItineraryDay, SiteSettings, TripDetail } from '../src/types/landing';
import {
  buildElevationProfile,
  parseItineraryDrafts,
  toItineraryDrafts,
} from '../src/utils/elevationProfile';

const ITINERARY: ItineraryDay[] = [
  { day: 1, title: 'Drive to Sankri', description: 'Road day.', altitudeFt: 6400 },
  {
    day: 2,
    title: 'Juda Ka Talab',
    description: 'Forest climb.',
    altitudeFt: 9100,
    distanceKm: 4,
  },
  { day: 3, title: 'Rest', description: 'No figures.', altitudeFt: null, distanceKm: null },
  {
    day: 4,
    title: 'Summit',
    description: 'Summit push.',
    altitudeFt: 12500,
    distanceKm: 9.5,
  },
];

const SETTINGS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: 'Tours & Expeditions',
  footerSummary: 'Raw Escape',
  whatsappUrl: 'https://wa.me/910000000000',
  socialLinks: [],
};

const TRIP: TripDetail = {
  id: 'trip-1',
  slug: 'kedarkantha',
  title: 'Kedarkantha Trek',
  locationSummary: 'Sankri, Uttarakhand',
  durationLabel: '5D/4N',
  difficulty: 'Moderate',
  shortDescription: 'Winter summit.',
  description: null,
  basePriceInr: 4999,
  priceFormatted: '₹4,999',
  coverImageUrl: 'https://example.com/kedar.jpg',
  coverImageAlt: 'Kedarkantha',
  isFeatured: false,
  categories: [],
  upcomingBatchesCount: 0,
  nextBatchDate: null,
  galleryImages: [],
  itinerary: ITINERARY,
  showElevationProfile: true,
  inclusions: [],
  exclusions: [],
  pickupPoints: [],
  batches: [],
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('elevation profile helpers', () => {
  it('plots only days with an altitude and totals every walked distance', () => {
    const profile = buildElevationProfile(ITINERARY);
    expect(profile).not.toBeNull();
    expect(profile?.points.map((p) => p.day)).toEqual([1, 2, 4]);
    expect(profile?.highestFt).toBe(12500);
    expect(profile?.totalDistanceKm).toBe(13.5);
    // Higher altitude sits higher on the plot; the ends keep a small inset.
    const [first, , last] = profile?.points ?? [];
    expect(last.y).toBeLessThan(first.y);
    expect(first.x).toBeGreaterThan(0);
    expect(last.x).toBeLessThan(100);
    // Ticks span the data on round steps.
    const ticks = profile?.ticks.map((t) => t.value) ?? [];
    expect(ticks[0]).toBeLessThanOrEqual(6400);
    expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(12500);
    expect(profile?.tableDays.map((d) => d.day)).toEqual([1, 2, 4]);
  });

  it('needs at least two altitudes to draw a profile', () => {
    expect(buildElevationProfile([ITINERARY[0]])).toBeNull();
    expect(buildElevationProfile([])).toBeNull();
  });

  it('parses admin rows, keeping blanks as null and rejecting out-of-range figures', () => {
    const drafts = toItineraryDrafts(ITINERARY);
    expect(drafts[1]).toMatchObject({ altitudeText: '9100', distanceText: '4' });
    const parsed = parseItineraryDrafts(drafts);
    expect(parsed.ok && parsed.value[2]).toEqual({
      day: 3,
      title: 'Rest',
      description: 'No figures.',
      altitudeFt: null,
      distanceKm: null,
      stay: null,
      meals: [],
    });

    const withStay = parseItineraryDrafts([
      { ...drafts[0], stay: '  Houseboat ', meals: ['Dinner', 'Breakfast'] },
    ]);
    expect(withStay.ok && withStay.value[0]).toMatchObject({
      stay: 'Houseboat',
      meals: ['Breakfast', 'Dinner'],
    });
    expect(parseItineraryDrafts([{ ...drafts[0], stay: 'x'.repeat(81) }])).toEqual({
      ok: false,
      error: 'Day 1 stay must be at most 80 characters.',
    });

    const badAltitude = parseItineraryDrafts([{ ...drafts[0], altitudeText: '6400.5' }]);
    expect(badAltitude).toEqual({
      ok: false,
      error: 'Day 1 altitude must be a whole number of feet from 0 to 30,000.',
    });
    const badDistance = parseItineraryDrafts([{ ...drafts[0], distanceText: '101' }]);
    expect(badDistance).toEqual({ ok: false, error: 'Day 1 distance must be from 0 to 100 km.' });
  });
});

describe('<ElevationProfileChart>', () => {
  it('summarises the profile, labels each point and shows a tooltip on focus', () => {
    render(<ElevationProfileChart itinerary={ITINERARY} />);
    const section = screen.getByRole('region', { name: 'Elevation & Distance Profile' });
    expect(within(section).getByTestId('elevation-summary')).toHaveTextContent(
      'Highest point 12,500 ft · 13.5 km on foot',
    );

    const summit = within(section).getByRole('button', {
      name: 'Day 4, Summit: 12,500 ft, 9.5 km walked',
    });
    expect(within(section).getAllByRole('button')).toHaveLength(3);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    fireEvent.focus(summit);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Day 4 · Summit12,500 ft · 9.5 km');
    fireEvent.blur(summit);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    const table = within(section).getByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(within(table).getByRole('rowheader', { name: 'Day 1 · Drive to Sankri' })).toBeInTheDocument();
  });

  it('renders nothing without enough figures', () => {
    const { container } = render(<ElevationProfileChart itinerary={[ITINERARY[0]]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('elevation profile on the trek page', () => {
  function renderTrek(trip: TripDetail) {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/public/trips/kedarkantha')) {
        return new Response(JSON.stringify(trip), { status: 200 });
      }
      if (url.includes('/api/public/batches')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify(SETTINGS), { status: 200 });
    });
    render(
      <MotionConfig reducedMotion="always">
        <MemoryRouter initialEntries={['/destinations/kedarkantha']}>
          <Routes>
            <Route path="/destinations/:slug" element={<TrekDetailPage />} />
          </Routes>
        </MemoryRouter>
      </MotionConfig>,
    );
  }

  it('shows the profile when the trip turns it on', async () => {
    renderTrek(TRIP);
    expect(
      await screen.findByRole('region', { name: 'Elevation & Distance Profile' }),
    ).toBeInTheDocument();
  });

  it('hides the profile when the toggle is off', async () => {
    renderTrek({ ...TRIP, showElevationProfile: false });
    await screen.findByRole('heading', { name: 'Kedarkantha Trek' });
    expect(
      screen.queryByRole('region', { name: 'Elevation & Distance Profile' }),
    ).not.toBeInTheDocument();
  });
});

describe('admin itinerary figures', () => {
  const ADMIN_TRIP: AdminTrip = {
    id: 'trip-1',
    slug: 'kedarkantha',
    title: 'Kedarkantha Trek',
    locationSummary: 'Sankri, Uttarakhand',
    durationLabel: '5D/4N',
    difficulty: 'Moderate',
    shortDescription: null,
    description: null,
    basePriceInr: 4999,
    originalPriceInr: null,
    showElevationProfile: false,
    coverImageUrl: 'https://cdn.example.com/cover.jpg',
    coverImageAlt: 'Cover',
    categoryIds: [],
    isFeatured: false,
    isPublished: true,
    createdAt: '2026-12-08T10:00:00Z',
    updatedAt: '2026-12-08T10:00:00Z',
  };

  it('prefills the figures, edits them, and saves them with the toggle', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).includes('/api/public/trips/kedarkantha')) {
        return new Response(JSON.stringify(TRIP), { status: 200 });
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...ADMIN_TRIP, ...body }), { status: 200 });
    });
    const onTripsChange = vi.fn();
    render(
      <AdminCatalogSection
        categories={[]}
        trips={[ADMIN_TRIP]}
        canManageCategories
        canManageTrips
        getToken={async () => 'token'}
        onCategoriesChange={vi.fn()}
        onTripsChange={onTripsChange}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    expect(await screen.findByLabelText('Day 2 highest altitude (ft)')).toHaveValue(9100);
    expect(screen.getByLabelText('Day 4 distance walked (km)')).toHaveValue(9.5);
    fireEvent.change(screen.getByLabelText('Day 3 distance walked (km)'), {
      target: { value: '2.5' },
    });
    fireEvent.click(screen.getByLabelText('Show Elevation & Distance Profile'));
    fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));

    await waitFor(() => expect(onTripsChange).toHaveBeenCalled());
    const patch = fetchSpy.mock.calls.find(([, init]) => init?.method === 'PATCH');
    const body = JSON.parse(String(patch?.[1]?.body)) as {
      showElevationProfile: boolean;
      itinerary: ItineraryDay[];
    };
    expect(body.showElevationProfile).toBe(true);
    expect(body.itinerary[2]).toMatchObject({ day: 3, altitudeFt: null, distanceKm: 2.5 });
    expect(body.itinerary[3]).toMatchObject({ day: 4, altitudeFt: 12500, distanceKm: 9.5 });
  });

  it('blocks saving an out-of-range altitude', async () => {
    // The input's own min/max stop the form first; parseItineraryDrafts is the backstop.
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify(TRIP), { status: 200 }),
    );
    render(
      <AdminCatalogSection
        categories={[]}
        trips={[ADMIN_TRIP]}
        canManageCategories
        canManageTrips
        getToken={async () => 'token'}
        onCategoriesChange={vi.fn()}
        onTripsChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const altitude = await screen.findByLabelText('Day 1 highest altitude (ft)');
    fireEvent.change(altitude, { target: { value: '40000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));

    expect(altitude).toBeInvalid();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
  });
});
