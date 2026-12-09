import { useEffect, useState } from 'react';
import { fetchPublicTripWeather } from '../../services/landingApi';
import type { LiveWeatherConfig, TrailCondition, TripWeather } from '../../types/landing';

interface TrailWeatherCardProps {
  tripSlug: string;
  config: LiveWeatherConfig;
  trailCondition?: TrailCondition | null;
  trailStatusNote?: string | null;
  hasWeatherLocation?: boolean;
}

const CONDITION_STYLES: Record<TrailCondition, string> = {
  CLEAR: 'bg-success/15 text-success border-success/30',
  SNOW_COVERED: 'bg-secondary-container text-on-secondary-container border-secondary/30',
  MONSOON_LUSH: 'bg-primary-container text-on-primary-container border-primary/30',
  PERMIT_LIMITED: 'bg-warning/15 text-warning border-warning/30',
};

function describeWmoCode(code: number): { label: string; badge: string } {
  if (code === 0) return { label: 'Clear sky', badge: '☀️' };
  if (code <= 3) return { label: 'Partly cloudy', badge: '⛅' };
  if (code === 45 || code === 48) return { label: 'Mountain mist', badge: '🌫️' };
  if (code >= 51 && code <= 67) return { label: 'Rain showers', badge: '🌧️' };
  if (code >= 71 && code <= 77) return { label: 'Snowfall', badge: '❄️' };
  if (code >= 80 && code <= 82) return { label: 'Heavy showers', badge: '🌦️' };
  if (code >= 85 && code <= 86) return { label: 'Snow showers', badge: '🌨️' };
  if (code >= 95) return { label: 'Thunderstorms', badge: '⛈️' };
  return { label: 'Mountain weather', badge: '🏔️' };
}

function formatDayShort(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(date.getTime())) return isoDate;
  return new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }).format(
    date,
  );
}

/**
 * Displays CMS trail condition status and optional 5-day Open-Meteo base-camp weather forecast.
 */
export function TrailWeatherCard({
  tripSlug,
  config,
  trailCondition,
  trailStatusNote,
  hasWeatherLocation = false,
}: TrailWeatherCardProps) {
  const [weather, setWeather] = useState<TripWeather | null>(null);
  const [loadingWeather, setLoadingWeather] = useState<boolean>(
    Boolean(config.enabled && hasWeatherLocation),
  );

  useEffect(() => {
    if (!config.enabled || !hasWeatherLocation) {
      setWeather(null);
      setLoadingWeather(false);
      return;
    }

    const controller = new AbortController();
    setLoadingWeather(true);
    fetchPublicTripWeather(tripSlug, controller.signal)
      .then((data) => setWeather(data))
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setWeather({ available: false, current: null, daily: [], fetchedAt: null });
      })
      .finally(() => setLoadingWeather(false));

    return () => controller.abort();
  }, [tripSlug, config.enabled, hasWeatherLocation]);

  if (!trailCondition && !trailStatusNote && (!config.enabled || !hasWeatherLocation)) {
    return null;
  }

  const conditionLabel = trailCondition ? config.conditionLabels[trailCondition] : null;
  const currentMeta = weather?.current ? describeWmoCode(weather.current.weatherCode) : null;

  return (
    <section
      aria-labelledby="trail-weather-heading"
      data-testid="trail-weather-card"
      className="p-gutter-lg rounded-xl border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-md"
    >
      <div className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="flex flex-col gap-1">
          <h2 id="trail-weather-heading" className="font-headline text-headline-sm text-on-surface">
            {config.heading}
          </h2>
          {trailStatusNote && (
            <p className="font-body text-body-md text-on-surface-variant">{trailStatusNote}</p>
          )}
        </div>

        {trailCondition && conditionLabel && (
          <div className="flex flex-col items-start sm:items-end gap-1">
            <span className="font-mono text-mono-sm text-on-surface-variant">
              {config.trailLabel}
            </span>
            <span
              data-testid="trail-condition-badge"
              className={`px-gutter-md py-1 rounded-full border font-label text-label-md ${CONDITION_STYLES[trailCondition]}`}
            >
              {conditionLabel}
            </span>
          </div>
        )}
      </div>

      {config.enabled && hasWeatherLocation && (
        <>
          {loadingWeather ? (
            <div
              aria-busy="true"
              className="h-24 rounded-lg bg-surface-container animate-pulse"
            />
          ) : weather?.available && weather.current ? (
            <div className="flex flex-col gap-gutter-md">
              <div className="p-gutter-md rounded-lg bg-surface border border-outline-variant flex flex-wrap items-center justify-between gap-gutter-md">
                <div className="flex items-center gap-gutter-md">
                  <span aria-hidden="true" className="text-3xl leading-none">
                    {currentMeta?.badge}
                  </span>
                  <div>
                    <p className="font-mono text-mono-sm text-on-surface-variant">
                      {config.currentLabel}
                    </p>
                    <p className="font-headline text-title-lg text-on-surface">
                      {Math.round(weather.current.temperatureC)}°C · {currentMeta?.label}
                    </p>
                  </div>
                </div>
                {weather.current.windKph !== null && (
                  <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                    Wind {Math.round(weather.current.windKph)} km/h
                  </p>
                )}
              </div>

              {weather.daily.length > 0 && (
                <div className="flex flex-col gap-gutter-sm">
                  <p className="font-mono text-mono-sm text-on-surface-variant">
                    {config.forecastLabel}
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-gutter-sm">
                    {weather.daily.map((day) => {
                      const dayMeta = describeWmoCode(day.weatherCode);
                      return (
                        <div
                          key={day.date}
                          className="p-gutter-sm rounded-lg bg-surface border border-outline-variant flex flex-col gap-1 text-center"
                        >
                          <span className="font-label text-label-sm text-on-surface-variant">
                            {formatDayShort(day.date)}
                          </span>
                          <span aria-hidden="true" className="text-xl leading-tight">
                            {dayMeta.badge}
                          </span>
                          <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                            {Math.round(day.maxC)}° / {Math.round(day.minC)}°
                          </span>
                          {day.precipitationChance !== null && (
                            <span className="font-mono text-[11px] text-on-surface-variant tabular-nums">
                              {day.precipitationChance}% rain
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <p className="font-body text-body-sm text-on-surface-variant">
              {config.unavailableMessage}
            </p>
          )}
        </>
      )}
    </section>
  );
}

