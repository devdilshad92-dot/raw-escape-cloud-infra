import { useEffect, useState, type CSSProperties } from 'react';
import { fetchTripWeather } from '../../services/landingApi';
import type {
  AnimationPreset,
  LiveWeather,
  TrailCondition,
  TripWeather,
} from '../../types/landing';
import {
  describeWeather,
  forecastWeekday,
  formatPrecipitationMm,
  formatTemperature,
  formatWeatherUpdatedAt,
  isSafeHttpsUrl,
} from '../../utils/weather';
import { WeatherIcon, type WeatherKind } from '../common/Icons';
import './TrailWeatherCard.css';

interface TrailWeatherCardProps {
  slug: string;
  /** CMS card settings; nothing renders until they load. */
  config: LiveWeather | null | undefined;
  trailCondition?: TrailCondition | null;
  trailStatusNote?: string | null;
  hasWeatherLocation?: boolean;
  /** CMS motion preset; NONE turns the ambient weather overlay off. */
  animationPreset?: AnimationPreset;
}

const CONDITION_STYLES: Record<TrailCondition, string> = {
  CLEAR: 'bg-success-container text-on-success-container',
  SNOW_COVERED: 'bg-primary-container text-on-primary-container',
  MONSOON_LUSH: 'bg-secondary-container text-on-secondary-container',
  PERMIT_LIMITED: 'bg-warning-container text-on-warning-container',
};

type AmbientKind = 'snow' | 'rain' | 'mist' | 'sun';

const AMBIENT_BY_WEATHER: Record<WeatherKind, AmbientKind> = {
  snow: 'snow',
  rain: 'rain',
  storm: 'rain',
  fog: 'mist',
  cloud: 'mist',
  clear: 'sun',
  partly: 'sun',
};

/** Fixed (not random) particle layouts so renders are stable and tests deterministic. */
const SNOW_PARTICLES = Array.from({ length: 14 }, (_, i) => ({
  x: `${(i * 37) % 100}%`,
  delay: `${-((i * 1.3) % 9).toFixed(1)}s`,
  duration: `${9 + (i % 5) * 1.6}s`,
  size: `${3 + (i % 3) * 1.5}px`,
}));

const RAIN_PARTICLES = Array.from({ length: 18 }, (_, i) => ({
  x: `${(i * 29 + 7) % 104}%`,
  delay: `${-((i * 0.37) % 1.8).toFixed(2)}s`,
  duration: `${0.9 + (i % 4) * 0.18}s`,
  size: `${18 + (i % 3) * 8}px`,
}));

function WeatherAmbient({ kind }: { kind: AmbientKind }) {
  const particles = kind === 'snow' ? SNOW_PARTICLES : kind === 'rain' ? RAIN_PARTICLES : [];
  return (
    <div
      aria-hidden="true"
      data-testid="weather-ambient"
      data-ambient={kind}
      className={`weather-ambient weather-ambient--${kind}`}
    >
      {particles.map((particle, index) => (
        <span
          key={index}
          className="weather-ambient__particle"
          style={
            {
              '--x': particle.x,
              '--delay': particle.delay,
              '--duration': particle.duration,
              '--size': particle.size,
            } as CSSProperties
          }
        />
      ))}
      {kind === 'mist' && (
        <>
          <span className="weather-ambient__mist" />
          <span className="weather-ambient__mist" />
        </>
      )}
      {kind === 'sun' && <span className="weather-ambient__sun" />}
    </div>
  );
}

type WeatherState = { status: 'loading' } | { status: 'done'; weather: TripWeather | null };

/** "Trail Conditions & Mountain Weather": admin trail status plus a live base-camp forecast. */
export function TrailWeatherCard({
  slug,
  config,
  trailCondition,
  trailStatusNote,
  hasWeatherLocation,
  animationPreset,
}: TrailWeatherCardProps) {
  const wantsWeather = Boolean(config?.enabled && hasWeatherLocation);
  const [state, setState] = useState<WeatherState>({ status: 'loading' });

  useEffect(() => {
    if (!wantsWeather) return;
    const controller = new AbortController();
    setState({ status: 'loading' });
    fetchTripWeather(slug, controller.signal)
      .then((weather) => setState({ status: 'done', weather }))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setState({ status: 'done', weather: null });
      });
    return () => controller.abort();
  }, [slug, wantsWeather]);

  if (!config || (!wantsWeather && !trailCondition && !trailStatusNote)) return null;

  const weather = state.status === 'done' ? state.weather : null;
  const showForecast = weather?.available === true;
  const ambient =
    showForecast && weather?.current && animationPreset !== 'NONE'
      ? AMBIENT_BY_WEATHER[describeWeather(weather.current.weatherCode).kind]
      : undefined;

  const locationName = showForecast ? weather?.locationName?.trim() || null : null;
  const headingText = locationName ? `Mountain weather: ${locationName}` : config.heading;
  const elevationM =
    showForecast && typeof weather?.locationElevationM === 'number'
      ? weather.locationElevationM
      : null;
  const updatedLabel = showForecast
    ? formatWeatherUpdatedAt(weather?.updatedAt ?? weather?.fetchedAt)
    : null;
  const hasRainMm = Boolean(
    showForecast && weather?.daily.some((day) => typeof day.precipitationMm === 'number'),
  );
  const hasRainChance = Boolean(
    showForecast && weather?.daily.some((day) => day.precipitationChance != null),
  );
  const sourceName = weather?.sourceName?.trim() || 'MET Norway';
  const sourceUrl = isSafeHttpsUrl(weather?.sourceUrl) ? weather.sourceUrl : null;
  const licenseName = weather?.licenseName?.trim() || 'CC BY 4.0';
  const licenseUrl = isSafeHttpsUrl(weather?.licenseUrl) ? weather.licenseUrl : null;

  return (
    <section
      aria-labelledby="trail-weather-heading"
      data-testid="trail-weather"
      className="relative isolate overflow-hidden flex flex-col gap-gutter-md p-gutter-lg rounded-lg border border-outline-variant bg-surface-container-low"
    >
      {ambient && <WeatherAmbient kind={ambient} />}
      <div className="flex flex-col gap-1">
        <h2 id="trail-weather-heading" className="font-headline text-headline-md text-on-surface">
          {headingText}
        </h2>
        {elevationM !== null && (
          <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
            Elevation {elevationM.toLocaleString('en-IN')} m
          </p>
        )}
      </div>

      {(trailCondition || trailStatusNote) && (
        <div className="flex flex-col gap-gutter-xs">
          <span className="font-label text-label-sm text-on-surface-variant">
            {config.trailLabel}
          </span>
          <div className="flex flex-wrap items-center gap-gutter-sm">
            {trailCondition && (
              <span
                data-testid="trail-condition"
                className={`inline-flex items-center min-h-[32px] px-gutter-md rounded-full font-label text-label-lg ${CONDITION_STYLES[trailCondition]}`}
              >
                {config.conditionLabels[trailCondition]}
              </span>
            )}
            {trailStatusNote && (
              <p className="font-body text-body-md text-on-surface">{trailStatusNote}</p>
            )}
          </div>
        </div>
      )}

      {wantsWeather && state.status === 'loading' && (
        <div aria-busy="true" aria-label="Loading the forecast" className="flex flex-col gap-gutter-sm">
          <div className="h-16 w-48 rounded-md bg-surface-container animate-pulse motion-reduce:animate-none" />
          <div className="h-24 rounded-md bg-surface-container animate-pulse motion-reduce:animate-none" />
        </div>
      )}

      {wantsWeather && state.status === 'done' && !showForecast && (
        <p role="status" className="font-body text-body-md text-on-surface-variant">
          {config.unavailableMessage}
        </p>
      )}

      {showForecast && weather && (
        <div className="flex flex-col gap-gutter-md">
          {weather.current && (
            <div data-testid="weather-now" className="flex items-center gap-gutter-md">
              <WeatherIcon
                kind={describeWeather(weather.current.weatherCode).kind}
                className="h-12 w-12 text-primary shrink-0"
              />
              <div className="flex flex-col">
                <span className="font-label text-label-sm text-on-surface-variant">
                  {config.currentLabel}
                </span>
                <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {formatTemperature(weather.current.temperatureC)}
                </span>
                <span className="font-body text-body-md text-on-surface-variant">
                  {describeWeather(weather.current.weatherCode).label}
                  {weather.current.windKph != null && (
                    <> · Wind {Math.round(weather.current.windKph)} km/h</>
                  )}
                </span>
              </div>
            </div>
          )}

          {weather.daily.length > 0 && (
            <div className="flex flex-col gap-gutter-sm max-w-2xl">
              <div className="flex flex-wrap items-baseline justify-between gap-x-gutter-md">
                <h3 className="font-label text-label-lg text-on-surface">{config.forecastLabel}</h3>
                <p aria-hidden="true" className="font-label text-label-sm text-on-surface-variant">
                  {hasRainMm && !hasRainChance
                    ? 'High · low · rain or snow'
                    : hasRainChance && !hasRainMm
                      ? 'High · low · chance of rain or snow'
                      : 'High · low · rain or snow'}
                </p>
              </div>
              <ul className="grid grid-cols-5 gap-gutter-xs sm:gap-gutter-sm">
                {weather.daily.map((day) => {
                  const described = describeWeather(day.weatherCode);
                  return (
                    <li
                      key={day.date}
                      data-testid="forecast-day"
                      className="flex min-w-0 flex-col items-center gap-1 px-0.5 py-gutter-sm rounded-md bg-surface text-center"
                    >
                      <span className="font-label text-label-sm text-on-surface-variant">
                        {forecastWeekday(day.date)}
                      </span>
                      <WeatherIcon kind={described.kind} className="h-7 w-7 text-primary" />
                      <span className="sr-only">{described.label}</span>
                      <span className="font-mono text-mono-md text-on-surface tabular-nums">
                        <span className="sr-only">High </span>
                        {formatTemperature(day.maxC)}
                      </span>
                      <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                        <span className="sr-only">Low </span>
                        {formatTemperature(day.minC)}
                      </span>
                      {typeof day.precipitationMm === 'number' && (
                        <span className="font-mono text-[11px] sm:text-mono-sm text-on-surface-variant tabular-nums whitespace-nowrap">
                          <span className="sr-only">Rain or snow </span>
                          {formatPrecipitationMm(day.precipitationMm)}
                        </span>
                      )}
                      {day.precipitationChance != null && (
                        <span className="font-mono text-[11px] sm:text-mono-sm text-on-surface-variant tabular-nums whitespace-nowrap">
                          <span className="sr-only">Chance of rain or snow </span>
                          {day.precipitationChance}%
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
              <p className="font-body text-label-sm text-on-surface-variant">
                This covers only the next few days, not a later departure date.
              </p>
            </div>
          )}

          <div className="flex flex-col gap-1 font-body text-label-sm text-on-surface-variant">
            <p>Conditions at higher elevations may differ.</p>
            {updatedLabel && <p className="tabular-nums">Updated {updatedLabel}</p>}
            <p>
              Based on data from{' '}
              {sourceUrl ? (
                <a
                  href={sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline hover:text-on-surface"
                >
                  {sourceName}
                </a>
              ) : (
                sourceName
              )}{' '}
              (
              {licenseUrl ? (
                <a
                  href={licenseUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline hover:text-on-surface"
                >
                  {licenseName}
                </a>
              ) : (
                licenseName
              )}
              )
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
