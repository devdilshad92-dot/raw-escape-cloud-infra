import type { TripWeather } from '../types/landing';
import { adminRequest } from './adminCmsApi';

export async function fetchWeatherPreview(
  token: string,
  params: { latitude: number; longitude: number; elevationM?: number | null; timezone?: string | null },
  signal?: AbortSignal,
): Promise<TripWeather> {
  const qs = new URLSearchParams({
    latitude: String(params.latitude),
    longitude: String(params.longitude),
  });
  if (params.elevationM != null) qs.set('elevationM', String(params.elevationM));
  if (params.timezone) qs.set('timezone', params.timezone);
  const res = await adminRequest(
    `/api/admin/weather/preview?${qs}`,
    token,
    { signal },
    'Unable to load the forecast.',
  );
  return (await res.json()) as TripWeather;
}
