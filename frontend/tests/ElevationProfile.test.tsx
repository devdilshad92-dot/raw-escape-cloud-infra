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
import { missingTrailDetails } from '../src/utils/trailDetails';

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
    expect(
      within(section).getByText('Highest point reached each day. Not a GPS track or navigation map.'),
    ).toBeInTheDocument();
  });

  it('renders a simple card for a single day with an altitude and applies id with scroll margin', () => {
    render(
      <ElevationProfileChart
        id="elevation"
        itinerary={[{ day: 1, title: 'Peak', description: 'Day trek.', altitudeFt: 7700, distanceKm: 12 }]}
      />,
    );
    const section = screen.getByRole('region', { name: 'Elevation & Distance Profile' });
    expect(section).toHaveAttribute('id', 'elevation');
    expect(section).toHaveClass('scroll-mt-40');
    expect(within(section).getByTestId('elevation-summary')).toHaveTextContent(
      'Highest point 7,700 ft · 12 km on foot',
    );
    expect(section.querySelector('svg')).toBeNull();
    expect(within(section).queryByRole('table')).not.toBeInTheDocument();
  });

  it('renders a single-day card without distance when distance is absent', () => {
    render(
      <ElevationProfileChart
        itinerary={[{ day: 1, title: 'Peak', description: 'Day trek.', altitudeFt: 7700 }]}
      />,
    );
    expect(screen.getByTestId('elevation-summary')).toHaveTextContent('Highest point 7,700 ft');
    expect(screen.getByTestId('elevation-summary').textContent).not.toContain('on foot');
  });

  it('renders nothing when no day has an altitude', () => {
    const { container } = render(
      <ElevationProfileChart
        itinerary={[{ day: 1, title: 'Rest', description: 'No altitude.', altitudeFt: null }]}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe('missingTrailDetails helper', () => {
  it('accepts 0 ft altitude and 0 coordinates as valid', () => {
    expect(
      missingTrailDetails({
        latitude: 0,
        longitude: 0,
        itinerary: [{ day: 1, title: 'Beach', description: 'Coastal walk.', altitudeFt: 0 }],
      }),
    ).toBeNull();
  });

  it('flags missing coordinates on the basics tab', () => {
    expect(
      missingTrailDetails({
        latitude: null,
        longitude: 78.18,
        itinerary: [{ day: 1, title: 'Start', description: 'Walk.', altitudeFt: 5000 }],
      }),
    ).toEqual({
      tab: 'basics',
      message: 'Add the weather location (latitude and longitude). It is required for every trek.',
    });
  });

  it('flags empty itinerary and missing day altitudes on the itinerary tab', () => {
    expect(
      missingTrailDetails({ latitude: 31.08, longitude: 78.18, itinerary: [] }),
    ).toMatchObject({ tab: 'itinerary' });

    expect(
      missingTrailDetails({
        latitude: 31.08,
        longitude: 78.18,
        itinerary: [
          { day: 1, title: 'A', description: 'd', altitudeFt: 6000 },
          { day: 2, title: 'B', description: 'd', altitudeFt: null },
          { day: 3, title: 'C', description: 'd', altitudeFt: undefined },
        ],
      }),
    ).toEqual({
      tab: 'itinerary',
      message: 'Add the altitude for day 2, 3. It is required for every trek.',
    });
  });

  it('skips only itinerary checks when itinerary is null', () => {
    expect(missingTrailDetails({ latitude: 31.08, longitude: 78.18, itinerary: null })).toBeNull();
    expect(missingTrailDetails({ latitude: null, longitude: null, itinerary: null })).toMatchObject({
      tab: 'basics',
    });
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

  it('shows the profile even when showElevationProfile is false', async () => {
    renderTrek({ ...TRIP, showElevationProfile: false });
    expect(
      await screen.findByRole('region', { name: 'Elevation & Distance Profile' }),
    ).toBeInTheDocument();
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
    latitude: 31.08,
    longitude: 78.18,
    showElevationProfile: false,
    coverImageUrl: 'https://cdn.example.com/cover.jpg',
    coverImageAlt: 'Cover',
    categoryIds: [],
    isFeatured: false,
    isPublished: true,
    createdAt: '2026-12-08T10:00:00Z',
    updatedAt: '2026-12-08T10:00:00Z',
  };

  it('prefills the figures, edits them, and always saves showElevationProfile true without toggle', async () => {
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

    expect(await screen.findByLabelText('Day 2 highest altitude in feet (required)')).toHaveValue(9100);
    expect(screen.getByLabelText('Day 4 distance walked (km)')).toHaveValue(9.5);
    expect(screen.queryByLabelText('Show Elevation & Distance Profile')).not.toBeInTheDocument();
    expect(
      screen.getByText('Altitude is required for every day. It draws the elevation profile on the trek page.'),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Day 3 highest altitude in feet (required)'), {
      target: { value: '0' },
    });
    fireEvent.change(screen.getByLabelText('Day 3 distance walked (km)'), {
      target: { value: '2.5' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));

    await waitFor(() => expect(onTripsChange).toHaveBeenCalled());
    const patch = fetchSpy.mock.calls.find(([, init]) => init?.method === 'PATCH');
    const body = JSON.parse(String(patch?.[1]?.body)) as {
      showElevationProfile: boolean;
      itinerary: ItineraryDay[];
    };
    expect(body.showElevationProfile).toBe(true);
    expect(body.itinerary[2]).toMatchObject({ day: 3, altitudeFt: 0, distanceKm: 2.5 });
    expect(body.itinerary[3]).toMatchObject({ day: 4, altitudeFt: 12500, distanceKm: 9.5 });
  });

  it('loads draft itinerary from the admin trip without calling the public endpoint', async () => {
    const draftTrip: AdminTrip = {
      ...ADMIN_TRIP,
      isPublished: false,
      latitude: null,
      longitude: null,
      itinerary: [
        { day: 1, title: 'Base camp', description: 'Arrive.', altitudeFt: 6000 },
        { day: 2, title: 'Summit', description: 'Climb.', altitudeFt: null },
      ],
      inclusions: ['Meals'],
      exclusions: ['Flights'],
      pickupPoints: [{ name: 'Dehradun', time: '06:00 AM', location: null }],
      packingList: [],
    };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...draftTrip, ...body }), { status: 200 });
    });
    const onTripsChange = vi.fn();
    render(
      <AdminCatalogSection
        categories={[]}
        trips={[draftTrip]}
        canManageCategories
        canManageTrips
        getToken={async () => 'token'}
        onCategoriesChange={vi.fn()}
        onTripsChange={onTripsChange}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    expect(await screen.findByLabelText('Day 1 highest altitude in feet (required)')).toHaveValue(6000);
    expect(screen.getByLabelText('Day 2 highest altitude in feet (required)')).toHaveValue(null);
    expect(fetchSpy.mock.calls.some(([input]) => String(input).includes('/api/public/trips/'))).toBe(false);

    // Draft saves cleanly even without coordinates or Day 2 altitude.
    fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));
    await waitFor(() => expect(onTripsChange).toHaveBeenCalled());
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true);
  });

  it('blocks publishing without altitude and sends no request', async () => {
    const tripWithMissingAlt: AdminTrip = {
      ...ADMIN_TRIP,
      itinerary: [
        { day: 1, title: 'Start', description: 'Walk.', altitudeFt: 6400 },
        { day: 2, title: 'Middle', description: 'Walk.', altitudeFt: null },
        { day: 3, title: 'High', description: 'Walk.', altitudeFt: null },
      ],
      inclusions: [],
      exclusions: [],
      pickupPoints: [],
      packingList: [],
    };
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    render(
      <AdminCatalogSection
        categories={[]}
        trips={[tripWithMissingAlt]}
        canManageCategories
        canManageTrips
        getToken={async () => 'token'}
        onCategoriesChange={vi.fn()}
        onTripsChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));

    expect(
      await screen.findByText('Add the altitude for day 2, 3. It is required for every trek.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Itinerary' })).toHaveAttribute('aria-selected', 'true');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('will not create a trek, even as a draft, until weather and elevation are filled in', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...ADMIN_TRIP, ...body, id: 'new' }), { status: 201 });
    });
    const onTripsChange = vi.fn();
    render(
      <AdminCatalogSection
        categories={[]}
        trips={[]}
        canManageCategories
        canManageTrips
        getToken={async () => 'token'}
        onCategoriesChange={vi.fn()}
        onTripsChange={onTripsChange}
      />,
    );
    fireEvent.click(screen.getAllByRole('button', { name: /New Destination|Add Destination|Create/ })[0]);
    const fill = (id: string, value: string) =>
      fireEvent.change(document.getElementById(id)!, { target: { value } });
    fill('trip-slug', 'new-trek');
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'New Trek' } });
    fireEvent.change(screen.getByLabelText('Location'), { target: { value: 'Coorg' } });
    fireEvent.change(screen.getByLabelText('Cover Image URL'), { target: { value: 'https://example.com/c.jpg' } });
    fireEvent.click(screen.getByLabelText('Published'));
    const form = screen.getByRole('button', { name: 'Save Destination' }).closest('form')!;

    fireEvent.submit(form);
    expect(await screen.findByText(/Add the weather location/)).toBeInTheDocument();
    const latitude = document.getElementById('trip-latitude')!;
    expect(latitude).toHaveAttribute('aria-required', 'true');
    fill('trip-latitude', '12.4');
    fill('trip-longitude', '75.7');

    // An empty day does not count, and a titled day still needs its altitude.
    fireEvent.submit(form);
    expect(await screen.findByText(/Add at least one itinerary day/)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Day 1 title'), { target: { value: 'Climb' } });
    fireEvent.submit(form);
    expect(await screen.findByText(/Add the altitude for day 1/)).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Day 1 highest altitude in feet (required)'), {
      target: { value: '5600' },
    });
    fireEvent.submit(form);
    await waitFor(() => expect(onTripsChange).toHaveBeenCalled());
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(body).toMatchObject({ isPublished: false, latitude: 12.4, longitude: 75.7 });
    expect(body.itinerary[0].altitudeFt).toBe(5600);
  });

  it('shows the missing trail details warning on the trip row', () => {
    const incomplete: AdminTrip = {
      ...ADMIN_TRIP,
      missingTrailDetails: ['Weather location (latitude and longitude)', 'Day 2 altitude'],
    };
    render(
      <AdminCatalogSection
        categories={[]}
        trips={[incomplete]}
        canManageCategories
        canManageTrips
        getToken={async () => 'token'}
        onCategoriesChange={vi.fn()}
        onTripsChange={vi.fn()}
      />,
    );
    expect(
      screen.getByText('Missing: Weather location (latitude and longitude); Day 2 altitude'),
    ).toBeInTheDocument();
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
    const altitude = await screen.findByLabelText('Day 1 highest altitude in feet (required)');
    fireEvent.change(altitude, { target: { value: '40000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));

    expect(altitude).toBeInvalid();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
  });
});
