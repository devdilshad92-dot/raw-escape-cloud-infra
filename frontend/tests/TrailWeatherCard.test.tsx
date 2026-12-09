import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TrailWeatherCard } from '../src/components/destinations/TrailWeatherCard';
import { fetchTripWeather } from '../src/services/landingApi';
import type { AnimationPreset, LiveWeather, TripWeather } from '../src/types/landing';

vi.mock('../src/services/landingApi', () => ({ fetchTripWeather: vi.fn() }));

const CONFIG: LiveWeather = {
  enabled: true,
  heading: 'Trail Conditions & Mountain Weather',
  currentLabel: 'Right now at base camp',
  forecastLabel: 'Next 5 days',
  trailLabel: 'Trail status',
  unavailableMessage: 'Forecast unavailable right now.',
  conditionLabels: {
    CLEAR: 'Clear',
    SNOW_COVERED: 'Snow covered',
    MONSOON_LUSH: 'Monsoon lush',
    PERMIT_LIMITED: 'Permit limited',
  },
};

function weatherWithCode(weatherCode: number): TripWeather {
  return {
    available: true,
    current: { temperatureC: 4, weatherCode, windKph: 12 },
    daily: [{ date: '2026-12-11', weatherCode, maxC: 6, minC: -2, precipitationChance: 40 }],
    fetchedAt: '2026-12-10T06:00:00Z',
  };
}

async function renderCard(weatherCode: number, animationPreset?: AnimationPreset) {
  vi.mocked(fetchTripWeather).mockResolvedValue(weatherWithCode(weatherCode));
  render(
    <TrailWeatherCard
      slug="kedarkantha"
      config={CONFIG}
      hasWeatherLocation
      animationPreset={animationPreset}
    />,
  );
  await screen.findByTestId('weather-now');
}

describe('TrailWeatherCard ambient weather', () => {
  beforeEach(() => vi.mocked(fetchTripWeather).mockReset());

  it('drifts snowflakes over a snowy forecast', async () => {
    await renderCard(73, 'SUBTLE');
    const ambient = screen.getByTestId('weather-ambient');
    expect(ambient).toHaveAttribute('data-ambient', 'snow');
    expect(ambient).toHaveClass('weather-ambient', 'weather-ambient--snow');
    expect(ambient).toHaveAttribute('aria-hidden', 'true');
    expect(ambient.querySelectorAll('.weather-ambient__particle').length).toBeGreaterThan(0);
  });

  it.each([
    [61, 'rain'],
    [53, 'drizzle'],
    [95, 'thunderstorm'],
  ])('shows rain streaks for code %i (%s)', async (code) => {
    await renderCard(code, 'CINEMATIC');
    const ambient = screen.getByTestId('weather-ambient');
    expect(ambient).toHaveClass('weather-ambient--rain');
    expect(ambient.querySelectorAll('.weather-ambient__particle').length).toBeGreaterThan(0);
  });

  it('adds a sun glow on a clear day', async () => {
    await renderCard(0);
    const ambient = screen.getByTestId('weather-ambient');
    expect(ambient).toHaveClass('weather-ambient--sun');
    expect(ambient.querySelector('.weather-ambient__sun')).not.toBeNull();
  });

  it('drifts a mist layer for fog', async () => {
    await renderCard(45, 'SUBTLE');
    const ambient = screen.getByTestId('weather-ambient');
    expect(ambient).toHaveClass('weather-ambient--mist');
    expect(ambient.querySelectorAll('.weather-ambient__mist')).toHaveLength(2);
  });

  it('renders no ambient layer when the CMS animation preset is NONE', async () => {
    await renderCard(73, 'NONE');
    expect(screen.queryByTestId('weather-ambient')).not.toBeInTheDocument();
  });

  it('renders no ambient layer when the forecast is unavailable', async () => {
    vi.mocked(fetchTripWeather).mockResolvedValue({
      available: false,
      current: null,
      daily: [],
      fetchedAt: null,
    });
    render(<TrailWeatherCard slug="kedarkantha" config={CONFIG} hasWeatherLocation />);
    await screen.findByText(CONFIG.unavailableMessage);
    expect(screen.queryByTestId('weather-ambient')).not.toBeInTheDocument();
  });
});
