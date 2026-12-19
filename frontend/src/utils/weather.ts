import type { WeatherKind } from '../components/common/Icons';

/** Plain-language description and icon for a WMO weather code. */
export function describeWeather(code: number): { label: string; kind: WeatherKind } {
  if (code === 0) return { label: 'Clear sky', kind: 'clear' };
  if (code === 1 || code === 2) return { label: 'Partly cloudy', kind: 'partly' };
  if (code === 3) return { label: 'Overcast', kind: 'cloud' };
  if (code === 45 || code === 48) return { label: 'Fog', kind: 'fog' };
  if (code >= 51 && code <= 57) return { label: 'Drizzle', kind: 'rain' };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) {
    return { label: 'Rain', kind: 'rain' };
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return { label: 'Snow', kind: 'snow' };
  }
  if (code >= 95) return { label: 'Thunderstorm', kind: 'storm' };
  return { label: 'Mixed conditions', kind: 'cloud' };
}

/** Whole-degree temperature with a true minus sign, e.g. "−3°C". */
export function formatTemperature(celsius: number): string {
  const rounded = Math.round(celsius);
  return `${rounded < 0 ? '−' : ''}${Math.abs(rounded)}°C`;
}

/** Short weekday for a forecast date ("2026-12-10" → "Thu"), read as a calendar date. */
export function forecastWeekday(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-IN', {
    weekday: 'short',
    timeZone: 'UTC',
  });
}

type CoordinatesResult =
  | { ok: true; latitude: number | null; longitude: number | null }
  | { ok: false; error: string };

/** Admin base-camp coordinates: both blank clears them; otherwise both must be in range. */
export function parseCoordinates(latitudeText: string, longitudeText: string): CoordinatesResult {
  const lat = latitudeText.trim();
  const lon = longitudeText.trim();
  if (!lat && !lon) return { ok: true, latitude: null, longitude: null };
  if (!lat || !lon) return { ok: false, error: 'Enter both latitude and longitude, or clear both.' };
  const latitude = Number(lat);
  const longitude = Number(lon);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    return { ok: false, error: 'Latitude must be a number between -90 and 90.' };
  }
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return { ok: false, error: 'Longitude must be a number between -180 and 180.' };
  }
  return { ok: true, latitude, longitude };
}

/** Format precipitation in millimetres (e.g. 2.4 -> "2.4 mm", 0 -> "0 mm"). */
export function formatPrecipitationMm(mm: number): string {
  const rounded = Math.round(mm * 10) / 10;
  return `${rounded === 0 ? 0 : rounded} mm`;
}

/** Format an ISO weather update timestamp in IST for public display. */
export function formatWeatherUpdatedAt(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

/** Allow only safe https:// links from API attribution payloads. */
export function isSafeHttpsUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export const MAX_TRAIL_NOTE_LENGTH = 200;
