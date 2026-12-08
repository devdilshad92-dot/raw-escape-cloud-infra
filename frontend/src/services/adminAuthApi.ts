import type { AdminProfile, AdminTokenPayload } from '../types/admin';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

export class AdminAuthError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'AdminAuthError';
    this.status = status;
  }
}

async function parseErrorDetail(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: string; message?: string };
    return body.detail || body.message || `${fallback} (HTTP ${response.status}).`;
  } catch {
    return `${fallback} (HTTP ${response.status}).`;
  }
}

/**
 * Authenticate administrator credentials and receive a short-lived in-memory access token
 * while the refresh token is set by the backend inside an HttpOnly cookie.
 */
export async function loginAdmin(email: string, password: string): Promise<AdminTokenPayload> {
  const response = await fetch(`${API_BASE_URL}/api/admin/auth/login`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, password }),
  });

  if (!response.ok) {
    const fallback =
      response.status === 429
        ? 'Too many login attempts. Please wait and try again.'
        : 'Invalid email or password.';
    throw new AdminAuthError(await parseErrorDetail(response, fallback), response.status);
  }

  return (await response.json()) as AdminTokenPayload;
}

/**
 * Refresh the short-lived access token using the HttpOnly refresh cookie.
 */
export async function refreshAdminSession(signal?: AbortSignal): Promise<AdminTokenPayload | null> {
  const response = await fetch(`${API_BASE_URL}/api/admin/auth/refresh`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
    },
    signal,
  });

  if (response.status === 401 || response.status === 403) {
    return null;
  }

  if (!response.ok) {
    throw new AdminAuthError(
      await parseErrorDetail(response, 'Unable to restore admin session'),
      response.status,
    );
  }

  return (await response.json()) as AdminTokenPayload;
}

/**
 * Fetch the currently authenticated administrator profile using the in-memory access token.
 */
export async function fetchCurrentAdmin(
  accessToken: string,
  signal?: AbortSignal,
): Promise<AdminProfile> {
  const response = await fetch(`${API_BASE_URL}/api/admin/auth/me`, {
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    signal,
  });

  if (!response.ok) {
    throw new AdminAuthError(
      await parseErrorDetail(response, 'Administrator session expired'),
      response.status,
    );
  }

  return (await response.json()) as AdminProfile;
}

/**
 * Clear the HttpOnly refresh cookie on the server.
 */
export async function logoutAdmin(): Promise<void> {
  await fetch(`${API_BASE_URL}/api/admin/auth/logout`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
    },
  });
}

