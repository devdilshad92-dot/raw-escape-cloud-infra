import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminAuthError, loginAdmin } from '../src/services/adminAuthApi';
import {
  ApiError,
  NETWORK_ERROR_MESSAGE,
  apiFetch,
  readErrorEnvelope,
  toApiError,
} from '../src/services/apiError';
import { fetchPublicTripDetail } from '../src/services/landingApi';

function errorResponse(body: unknown, status: number): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('readErrorEnvelope', () => {
  it('reads code and message from the backend error envelope', async () => {
    const parsed = await readErrorEnvelope(
      errorResponse({ error: { code: 'conflict', message: 'Not enough seats.' } }, 409),
    );
    expect(parsed).toEqual({ code: 'conflict', message: 'Not enough seats.' });
  });

  it('falls back to legacy detail strings and tolerates non-JSON bodies', async () => {
    expect(await readErrorEnvelope(errorResponse({ detail: 'Not Found' }, 404))).toEqual({
      code: null,
      message: 'Not Found',
    });
    expect(await readErrorEnvelope(errorResponse('<html>502</html>', 502))).toEqual({
      code: null,
      message: null,
    });
  });
});

describe('toApiError', () => {
  it('uses the server message with status and code', async () => {
    const error = await toApiError(
      errorResponse({ error: { code: 'conflict', message: 'Seat reservation has expired.' } }, 409),
      'Unable to create order',
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error.message).toBe('Seat reservation has expired.');
    expect(error.status).toBe(409);
    expect(error.code).toBe('conflict');
  });

  it('uses friendly fallback copy when server messages are suppressed or missing', async () => {
    const hidden = await toApiError(
      errorResponse({ error: { code: 'not_found', message: 'Settings not configured.' } }, 404),
      'Unable to load page',
      { useServerMessage: false },
    );
    expect(hidden.message).toBe('Unable to load page (HTTP 404).');
    expect(hidden.code).toBe('not_found');

    const missing = await toApiError(errorResponse('', 500), 'Unable to load page');
    expect(missing.message).toBe('Unable to load page (HTTP 500).');
  });
});

describe('apiFetch', () => {
  it('turns connection failures into a friendly network error', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(apiFetch('/api/public/landing')).rejects.toMatchObject({
      message: NETWORK_ERROR_MESSAGE,
      status: 0,
      code: 'network_error',
    });
  });

  it('rethrows aborts so callers can ignore cancelled requests', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new DOMException('Aborted', 'AbortError'));

    await expect(apiFetch('/api/public/landing')).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('API clients', () => {
  it('admin login surfaces backend messages as AdminAuthError', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      errorResponse({ error: { code: 'unauthorized', message: 'Invalid email or password.' } }, 401),
    );

    const failure = loginAdmin('admin@rawescape.in', 'wrong-password');
    await expect(failure).rejects.toBeInstanceOf(AdminAuthError);
    await expect(failure).rejects.toMatchObject({
      message: 'Invalid email or password.',
      status: 401,
      code: 'unauthorized',
    });
  });

  it('public catalog requests keep status but hide operational server messages', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      errorResponse({ error: { code: 'not_found', message: 'Trip row missing in DB.' } }, 404),
    );

    await expect(fetchPublicTripDetail('missing-trek')).rejects.toMatchObject({
      status: 404,
      code: 'not_found',
      message: 'Unable to load trek details (HTTP 404).',
    });
  });
});
