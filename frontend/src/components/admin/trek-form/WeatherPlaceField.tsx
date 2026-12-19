import { useEffect, useRef, useState } from 'react';
import { fetchWeatherPreview } from '../../../services/weatherPreviewApi';
import type { TripWeather } from '../../../types/landing';
import {
  LOCATION_STATUS_LABELS,
  formatElevationM,
  type LocationSummary,
} from '../../../types/locations';
import {
  describeWeather,
  forecastWeekday,
  formatPrecipitationMm,
  formatTemperature,
  formatWeatherUpdatedAt,
  parseCoordinates,
} from '../../../utils/weather';
import { LocationPicker } from '../locations/LocationPicker';
import { SECONDARY_BTN, TEXT_INPUT } from './styles';

export interface WeatherPlacePatch {
  latitude?: string;
  longitude?: string;
  weatherLocationId?: string | null;
  weatherLocationLabel?: string;
}

interface WeatherPlaceFieldProps {
  latitude: string;
  longitude: string;
  weatherLocationId: string | null;
  weatherLocationLabel: string;
  /** Details of the linked weather place, once loaded. */
  linked: LocationSummary | null;
  /** The trek's own library place, offered as a shortcut. */
  tripPlace: LocationSummary | null;
  onChange: (patch: WeatherPlacePatch) => void;
  getToken: () => Promise<string | null>;
  adminId?: string;
}

type LocatedPlace = Pick<LocationSummary, 'id' | 'name' | 'latitude' | 'longitude'>;

export const MAX_WEATHER_LABEL = 120;

/** Picks where the trek page forecast is taken from. The coordinates stay editable by hand. */
export function WeatherPlaceField({
  latitude,
  longitude,
  weatherLocationId,
  weatherLocationLabel,
  linked,
  tripPlace,
  onChange,
  getToken,
  adminId,
}: WeatherPlaceFieldProps) {
  const [pending, setPending] = useState<LocatedPlace | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ key: string; weather: TripWeather } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const tokenRef = useRef(getToken);
  const aliveRef = useRef(true);
  useEffect(() => {
    tokenRef.current = getToken;
  });
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const coordinates = parseCoordinates(latitude, longitude);
  const ready = coordinates.ok && coordinates.latitude !== null && coordinates.longitude !== null;
  const coordKey = `${latitude.trim()},${longitude.trim()}`;

  const fillFrom = (chosen: LocatedPlace) => {
    setPending(null);
    setMessage(null);
    onChange({
      latitude: String(chosen.latitude),
      longitude: String(chosen.longitude),
      weatherLocationId: chosen.id,
    });
  };

  const choose = (chosen: LocatedPlace | null) => {
    setPending(null);
    setMessage(null);
    if (!chosen) {
      onChange({ weatherLocationId: null });
      return;
    }
    if (chosen.latitude === null || chosen.longitude === null) {
      setMessage(`${chosen.name} has no coordinates yet. Add them in Places, or type them below.`);
      return;
    }
    const hasTyped = latitude.trim() !== '' || longitude.trim() !== '';
    const isSame =
      hasTyped && Number(latitude) === chosen.latitude && Number(longitude) === chosen.longitude;
    if (hasTyped && !isSame) setPending(chosen);
    else fillFrom(chosen);
  };

  const withToken = async <T,>(job: (token: string) => Promise<T>): Promise<T> => {
    const token = await tokenRef.current();
    if (!token) throw new Error('Administrator session expired.');
    return job(token);
  };

  const loadPreview = async () => {
    if (!coordinates.ok || coordinates.latitude === null || coordinates.longitude === null) return;
    const at = { latitude: coordinates.latitude, longitude: coordinates.longitude };
    setPreviewError(null);
    setLoading(true);
    try {
      const weather = await withToken((token) =>
        fetchWeatherPreview(token, { ...at, elevationM: linked?.elevationM, timezone: linked?.timezone }),
      );
      if (aliveRef.current) setPreview({ key: coordKey, weather });
    } catch (err) {
      if (aliveRef.current) setPreviewError(err instanceof Error ? err.message : 'Unable to load the forecast.');
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  };

  const weather = preview?.key === coordKey ? preview.weather : null;
  const nameHidden = linked !== null && (!linked.isPublic || linked.status !== 'VERIFIED');

  return (
    <div className="flex flex-col gap-3 sm:col-span-2">
      <LocationPicker
        id="trip-weather-place"
        label="Weather place (optional)"
        value={weatherLocationId}
        onChange={choose}
        getToken={getToken}
        adminId={adminId}
        helpText="Choose a saved base camp, village or summit to fill the coordinates, or type them below."
      />
      {tripPlace && tripPlace.id !== weatherLocationId && (
        <button type="button" onClick={() => choose(tripPlace)} className={`${SECONDARY_BTN} self-start`}>
          Same as the trek&apos;s place
        </button>
      )}
      {pending && (
        <div role="alert" className="rounded-xl bg-warning-container p-3 text-sm text-on-warning-container">
          <p>
            Replace the current weather coordinates ({latitude.trim() || '?'}, {longitude.trim() || '?'}) with{' '}
            {pending.name} ({pending.latitude}, {pending.longitude})?
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => fillFrom(pending)} className={SECONDARY_BTN}>
              Replace
            </button>
            <button type="button" onClick={() => setPending(null)} className={SECONDARY_BTN}>
              Keep mine
            </button>
          </div>
        </div>
      )}
      {message && (
        <p role="alert" className="rounded-xl bg-warning-container p-3 text-sm text-on-warning-container">
          {message}
        </p>
      )}
      {linked && (
        <p className="break-words text-sm text-admin-gray-600">
          {[linked.name, LOCATION_STATUS_LABELS[linked.status], formatElevationM(linked.elevationM)]
            .filter(Boolean)
            .join(' · ')}
          {linked.mapUrl && (
            <>
              {' · '}
              <a href={linked.mapUrl} target="_blank" rel="noopener noreferrer" className="underline">
                Open map
              </a>
            </>
          )}
        </p>
      )}
      <div className="flex flex-col gap-1">
        <label htmlFor="trip-weather-label" className="font-label text-label-sm text-admin-gray-500">
          Weather place name shown on the website (optional)
        </label>
        <input
          id="trip-weather-label"
          type="text"
          maxLength={MAX_WEATHER_LABEL}
          value={weatherLocationLabel}
          onChange={(e) => onChange({ weatherLocationLabel: e.target.value })}
          className={TEXT_INPUT}
        />
        {nameHidden && !weatherLocationLabel.trim() && (
          <p className="text-sm text-admin-gray-600">
            {linked.name} is {linked.isPublic ? 'not verified' : 'private'}, so its name stays hidden on the
            website unless you type one here.
          </p>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <button type="button" disabled={!ready || loading} onClick={() => void loadPreview()} className={`${SECONDARY_BTN} self-start`}>
          {loading ? 'Loading…' : weather ? 'Refresh forecast' : 'Preview forecast'}
        </button>
        {previewError && (
          <p role="alert" className="text-sm text-danger-ink">
            {previewError}
          </p>
        )}
        {weather && !weather.available && (
          <p role="status" className="text-sm text-admin-gray-600">
            No forecast is available right now. Check that the weather contact is set on the server.
          </p>
        )}
        {weather?.available && (
          <div role="status" className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3 text-sm text-admin-gray-800">
            {weather.current && (
              <p className="font-semibold">
                Now: {formatTemperature(weather.current.temperatureC)},{' '}
                {describeWeather(weather.current.weatherCode).label}
              </p>
            )}
            <ul className="mt-1 flex flex-col gap-0.5">
              {weather.daily.map((day) => (
                <li key={day.date}>
                  {forecastWeekday(day.date)}: {formatTemperature(day.minC)} to {formatTemperature(day.maxC)},{' '}
                  {describeWeather(day.weatherCode).label}
                  {day.precipitationMm != null && `, ${formatPrecipitationMm(day.precipitationMm)} rain`}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-admin-gray-600">
              {weather.sourceName && `Based on data from ${weather.sourceName}`}
              {weather.licenseName && ` (${weather.licenseName})`}
              {formatWeatherUpdatedAt(weather.updatedAt ?? weather.fetchedAt) &&
                ` · Updated ${formatWeatherUpdatedAt(weather.updatedAt ?? weather.fetchedAt)} IST`}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
