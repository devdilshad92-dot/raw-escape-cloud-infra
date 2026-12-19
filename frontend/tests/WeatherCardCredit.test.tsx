import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveWeatherEditor } from '../src/components/admin/LiveWeatherEditor';
import { TrailWeatherCard } from '../src/components/destinations/TrailWeatherCard';
import { fetchTripWeather } from '../src/services/landingApi';
import type { LiveWeather, TripWeather } from '../src/types/landing';

vi.mock('../src/services/landingApi', () => ({ fetchTripWeather: vi.fn() }));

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

const FULL_WEATHER: TripWeather = {
  available: true,
  locationName: 'Test Base Camp',
  locationElevationM: 1950,
  current: { temperatureC: 11, weatherCode: 61, windKph: 14 },
  daily: [
    {
      date: '2026-12-11',
      weatherCode: 61,
      maxC: 14,
      minC: 6,
      precipitationChance: null,
      precipitationMm: 2.4,
    },
    {
      date: '2026-12-12',
      weatherCode: 0,
      maxC: 16,
      minC: 7,
      precipitationChance: 30,
      precipitationMm: 0,
    },
  ],
  fetchedAt: '2026-12-10T06:00:00Z',
  updatedAt: '2026-12-10T05:30:00Z',
  sourceName: 'MET Norway',
  sourceUrl: 'https://api.met.no/',
  licenseName: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
};

describe('TrailWeatherCard credit, names and rain', () => {
  beforeEach(() => vi.mocked(fetchTripWeather).mockReset());

  it('shows location name, elevation, rain in mm, optional percent, update time, notes and MET Norway credit', async () => {
    vi.mocked(fetchTripWeather).mockResolvedValue(FULL_WEATHER);
    render(<TrailWeatherCard slug="test-trek" config={CONFIG} hasWeatherLocation />);

    expect(
      await screen.findByRole('heading', { name: 'Mountain weather: Test Base Camp' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Elevation 1,950 m')).toBeInTheDocument();
    expect(screen.getByText('Conditions at higher elevations may differ.')).toBeInTheDocument();
    expect(
      screen.getByText('This covers only the next few days, not a later departure date.'),
    ).toBeInTheDocument();
    expect(screen.getByText('2.4 mm')).toBeInTheDocument();
    expect(screen.getByText('0 mm')).toBeInTheDocument();
    expect(screen.getByText('30%')).toBeInTheDocument();
    expect(screen.getByText(/^Updated /)).toBeInTheDocument();

    const sourceLink = screen.getByRole('link', { name: 'MET Norway' });
    expect(sourceLink).toHaveAttribute('href', 'https://api.met.no/');
    expect(sourceLink).toHaveAttribute('target', '_blank');
    expect(sourceLink).toHaveAttribute('rel', 'noopener noreferrer');

    const licenseLink = screen.getByRole('link', { name: 'CC BY 4.0' });
    expect(licenseLink).toHaveAttribute('href', 'https://creativecommons.org/licenses/by/4.0/');
    expect(licenseLink).toHaveAttribute('target', '_blank');
    expect(licenseLink).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('falls back to config heading and renders cleanly when optional fields are missing', async () => {
    vi.mocked(fetchTripWeather).mockResolvedValue({
      available: true,
      current: { temperatureC: 20, weatherCode: 0, windKph: null },
      daily: [],
      fetchedAt: null,
    });
    render(<TrailWeatherCard slug="test-trek" config={CONFIG} hasWeatherLocation />);

    expect(
      await screen.findByRole('heading', { name: CONFIG.heading }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^Elevation /)).not.toBeInTheDocument();
    expect(screen.getByText(/Based on data from MET Norway \(CC BY 4\.0\)/)).toBeInTheDocument();
  });

  it('renders 0 m elevation properly', async () => {
    vi.mocked(fetchTripWeather).mockResolvedValue({
      ...FULL_WEATHER,
      locationElevationM: 0,
    });
    render(<TrailWeatherCard slug="test-trek" config={CONFIG} hasWeatherLocation />);

    expect(await screen.findByText('Elevation 0 m')).toBeInTheDocument();
  });

  it('updates LiveWeatherEditor text for MET Norway, 3-hour refresh and WEATHER_CONTACT', () => {
    render(<LiveWeatherEditor value={CONFIG} onChange={vi.fn()} />);
    expect(screen.getByText(/MET Norway/)).toBeInTheDocument();
    expect(screen.getByText(/every 3 hours/)).toBeInTheDocument();
    expect(screen.getByText('WEATHER_CONTACT')).toBeInTheDocument();
  });
});
