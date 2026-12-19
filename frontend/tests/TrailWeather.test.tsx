import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminCatalogSection } from '../src/components/admin/AdminCatalogSection';
import { AdminSiteSettingsSection } from '../src/components/admin/AdminSiteSettingsSection';
import { TrailWeatherCard } from '../src/components/destinations/TrailWeatherCard';
import type { AdminSettingsRecord, AdminTrip } from '../src/types/admin';
import type { LiveWeather, TripDetail, TripWeather } from '../src/types/landing';
import { normalizeLiveWeather } from '../src/utils/liveWeatherDraft';
import {
  describeWeather,
  forecastWeekday,
  formatTemperature,
  parseCoordinates,
} from '../src/utils/weather';

const CONFIG: LiveWeather = {
  enabled: true,
  heading: 'Trail Conditions & Mountain Weather',
  currentLabel: 'Now at base camp',
  forecastLabel: '5-day forecast',
  trailLabel: 'Trail status',
  unavailableMessage: 'Live weather is unavailable right now.',
  conditionLabels: {
    CLEAR: 'Clear trail',
    SNOW_COVERED: 'Snow on the trail',
    MONSOON_LUSH: 'Monsoon green',
    PERMIT_LIMITED: 'Limited permits',
  },
};

const WEATHER: TripWeather = {
  available: true,
  current: { temperatureC: -3.4, weatherCode: 71, windKph: 12.5 },
  daily: [
    { date: '2026-12-10', weatherCode: 71, maxC: 2, minC: -8, precipitationChance: 80 },
    { date: '2026-12-11', weatherCode: 3, maxC: 4.5, minC: -6.5, precipitationChance: 20 },
    { date: '2026-12-12', weatherCode: 0, maxC: 6.1, minC: -5, precipitationChance: 0 },
    { date: '2026-12-13', weatherCode: 0, maxC: 5, minC: -7.2, precipitationChance: null },
    { date: '2026-12-14', weatherCode: 95, maxC: 4, minC: -6, precipitationChance: 10 },
  ],
  sourceName: 'MET Norway',
  sourceUrl: 'https://api.met.no/',
  fetchedAt: '2026-12-10T08:00:00Z',
};

function mockWeather(response: TripWeather | 'error') {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    response === 'error'
      ? new Response('{}', { status: 500 })
      : new Response(JSON.stringify(response), { status: 200 }),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('weather helpers', () => {
  it('describes WMO codes and formats temperatures and days', () => {
    expect(describeWeather(0)).toEqual({ label: 'Clear sky', kind: 'clear' });
    expect(describeWeather(73).kind).toBe('snow');
    expect(describeWeather(81).kind).toBe('rain');
    expect(describeWeather(99).kind).toBe('storm');
    expect(describeWeather(42).label).toBe('Mixed conditions');
    expect(formatTemperature(-3.4)).toBe('−3°C');
    expect(formatTemperature(4.5)).toBe('5°C');
    expect(forecastWeekday('2026-12-10')).toBe('Thu');
  });

  it('parses base-camp coordinates as a pair', () => {
    expect(parseCoordinates(' ', '')).toEqual({ ok: true, latitude: null, longitude: null });
    expect(parseCoordinates('31.08', '78.18')).toEqual({
      ok: true,
      latitude: 31.08,
      longitude: 78.18,
    });
    expect(parseCoordinates('31.08', '')).toMatchObject({ ok: false });
    expect(parseCoordinates('95', '78')).toMatchObject({ ok: false, error: expect.stringContaining('Latitude') });
    expect(parseCoordinates('31', 'east')).toMatchObject({ ok: false, error: expect.stringContaining('Longitude') });
  });

  it('trims the weather card text and rejects blanks', () => {
    const result = normalizeLiveWeather({
      ...CONFIG,
      heading: '  Mountain   weather ',
      conditionLabels: { ...CONFIG.conditionLabels, CLEAR: ' Clear  path ' },
    });
    expect(result.value?.heading).toBe('Mountain weather');
    expect(result.value?.conditionLabels.CLEAR).toBe('Clear path');
    expect(normalizeLiveWeather({ ...CONFIG, forecastLabel: ' ' }).error).toContain('Forecast label');
    expect(
      normalizeLiveWeather({ ...CONFIG, conditionLabels: { ...CONFIG.conditionLabels, MONSOON_LUSH: '' } })
        .error,
    ).toContain('Monsoon lush');
  });
});

describe('trail weather card', () => {
  it('shows the trail badge, note, current weather and five-day forecast', async () => {
    const fetchSpy = mockWeather(WEATHER);
    render(
      <TrailWeatherCard
        slug="kedarkantha"
        config={CONFIG}
        trailCondition="SNOW_COVERED"
        trailStatusNote="Microspikes needed."
        hasWeatherLocation
      />,
    );
    expect(screen.getByRole('heading', { name: CONFIG.heading })).toBeInTheDocument();
    expect(screen.getByTestId('trail-condition')).toHaveTextContent('Snow on the trail');
    expect(screen.getByText('Microspikes needed.')).toBeInTheDocument();
    expect(screen.getByLabelText('Loading the forecast')).toHaveAttribute('aria-busy', 'true');

    const now = await screen.findByTestId('weather-now');
    expect(now).toHaveTextContent('−3°C');
    expect(now).toHaveTextContent('Snow · Wind 13 km/h');
    const days = screen.getAllByTestId('forecast-day');
    expect(days).toHaveLength(5);
    expect(days[0]).toHaveTextContent('Thu');
    expect(days[0]).toHaveTextContent('High 2°C');
    expect(days[0]).toHaveTextContent('Low −8°C');
    expect(days[0]).toHaveTextContent('80%');
    expect(screen.getByRole('link', { name: 'MET Norway' })).toHaveAttribute(
      'href',
      'https://api.met.no/',
    );
    expect(String(fetchSpy.mock.calls[0][0])).toContain('/api/public/trips/kedarkantha/weather');
  });

  it.each([
    ['the server reports it unavailable', { available: false, current: null, daily: [], fetchedAt: null } as TripWeather],
    ['the request fails', 'error' as const],
  ])('shows the CMS fallback message when %s', async (_case, response) => {
    mockWeather(response);
    render(<TrailWeatherCard slug="kedarkantha" config={CONFIG} hasWeatherLocation />);
    expect(await screen.findByRole('status')).toHaveTextContent(CONFIG.unavailableMessage);
    expect(screen.queryByTestId('forecast-day')).not.toBeInTheDocument();
  });

  it('keeps the trail badge but skips the forecast when live weather is off', () => {
    const fetchSpy = mockWeather(WEATHER);
    render(
      <TrailWeatherCard
        slug="kedarkantha"
        config={{ ...CONFIG, enabled: false }}
        trailCondition="CLEAR"
        hasWeatherLocation
      />,
    );
    expect(screen.getByTestId('trail-condition')).toHaveTextContent('Clear trail');
    expect(screen.queryByLabelText('Loading the forecast')).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('renders nothing without a location, a badge or a note', () => {
    const fetchSpy = mockWeather(WEATHER);
    const { container } = render(<TrailWeatherCard slug="kedarkantha" config={CONFIG} />);
    expect(container).toBeEmptyDOMElement();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('admin trail and weather fields', () => {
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
    trailCondition: 'SNOW_COVERED',
    trailStatusNote: 'Microspikes needed.',
    coverImageUrl: 'https://cdn.example.com/cover.jpg',
    coverImageAlt: 'Cover',
    categoryIds: [],
    isFeatured: false,
    isPublished: true,
    createdAt: '2026-12-08T10:00:00Z',
    updatedAt: '2026-12-08T10:00:00Z',
  };
  const DETAIL = {
    slug: 'kedarkantha',
    itinerary: [{ day: 1, title: 'Arrival', description: 'Reach Sankri.', altitudeFt: 6400 }],
    packingList: [],
    inclusions: [],
    exclusions: [],
    pickupPoints: [],
    galleryImages: [],
    batches: [],
  } as unknown as TripDetail;

  function renderCatalog() {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).includes('/api/public/trips/kedarkantha')) {
        return new Response(JSON.stringify(DETAIL), { status: 200 });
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
    return { fetchSpy, onTripsChange };
  }

  it('prefills and saves the location, trail condition and note', async () => {
    const { fetchSpy, onTripsChange } = renderCatalog();
    expect(screen.getByLabelText('Base-camp latitude (required)')).toHaveValue('31.08');
    expect(screen.getByLabelText('Trail condition')).toHaveValue('SNOW_COVERED');
    fireEvent.change(screen.getByLabelText('Trail condition'), { target: { value: 'CLEAR' } });
    fireEvent.change(screen.getByLabelText('Trail status note'), { target: { value: '  ' } });
    fireEvent.change(screen.getByLabelText('Base-camp longitude (required)'), {
      target: { value: '78.2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));

    await waitFor(() => expect(onTripsChange).toHaveBeenCalled());
    const patch = fetchSpy.mock.calls.find(([, init]) => init?.method === 'PATCH');
    expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({
      latitude: 31.08,
      longitude: 78.2,
      trailCondition: 'CLEAR',
      trailStatusNote: null,
    });
  });

  it('blocks saving half a location', async () => {
    const { fetchSpy } = renderCatalog();
    fireEvent.change(screen.getByLabelText('Base-camp longitude (required)'), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));
    expect(await screen.findByText('Enter both latitude and longitude, or clear both.')).toBeInTheDocument();
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
  });
});

describe('admin weather card settings', () => {
  it('edits the toggle and badge text and saves them', async () => {
    const settings = {
      id: 1,
      siteTitle: 'Raw Escape',
      tagline: '',
      logoUrl: null,
      footerSummary: '',
      whatsappUrl: null,
      contactEmail: null,
      contactPhone: null,
      socialLinks: [],
      announcementMessage: null,
      announcementCtaLabel: null,
      announcementCtaHref: null,
      announcementVisible: false,
      heroHeadline: null,
      heroSubheadline: null,
      heroImageUrl: null,
      heroImageAlt: null,
      heroCtaLabel: null,
      heroCtaHref: null,
      sectionsConfig: [],
      socialGallery: null,
      trustBadges: [],
      liveWeather: CONFIG,
      updatedAt: '2026-12-10T10:00:00Z',
    } as AdminSettingsRecord;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...settings, ...body }), { status: 200 });
    });
    const onSaved = vi.fn();
    render(<AdminSiteSettingsSection settings={settings} getToken={async () => 't'} onSaved={onSaved} />);

    fireEvent.click(screen.getByLabelText('Show the live base-camp forecast (trips with coordinates only)'));
    fireEvent.change(screen.getByLabelText('Permit limited badge text'), {
      target: { value: ' Permits  capped ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)) as { liveWeather: LiveWeather };
    expect(body.liveWeather.enabled).toBe(false);
    expect(body.liveWeather.conditionLabels.PERMIT_LIMITED).toBe('Permits capped');
  });
});
