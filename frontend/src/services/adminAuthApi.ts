import type {
  AdminLoginResponse,
  AdminProfile,
  AdminTokenPayload,
  AdminTwoFactorRecoveryCodesPayload,
  AdminTwoFactorSetupPayload,
  AdminTwoFactorStatus,
} from '../types/admin';
import { ApiError, apiFetch, toApiError } from './apiError';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

/** Admin API failure; extends ApiError so callers can read `status` and `code`. */
export class AdminAuthError extends ApiError {
  constructor(message: string, status: number, code: string | null = null) {
    super(message, status, code);
    this.name = 'AdminAuthError';
  }
}

async function toAdminAuthError(response: Response, fallback: string): Promise<AdminAuthError> {
  const error = await toApiError(response, fallback);
  return new AdminAuthError(error.message, error.status, error.code);
}

/**
 * Authenticate administrator credentials and receive a short-lived in-memory access token
 * while the refresh token is set by the backend inside an HttpOnly cookie.
 */
export async function loginAdmin(email: string, password: string): Promise<AdminLoginResponse> {
  const response = await apiFetch(`${API_BASE_URL}/api/admin/auth/login`, {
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
    throw await toAdminAuthError(response, fallback);
  }

  return (await response.json()) as AdminLoginResponse;
}

/**
 * Complete the second login step with a short-lived challenge JWT and TOTP or recovery code.
 */
export async function verifyTwoFactorLogin(
  challengeToken: string,
  code: string,
): Promise<AdminTokenPayload> {
  const response = await apiFetch(`${API_BASE_URL}/api/admin/auth/login/two-factor`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ challengeToken, code }),
  });

  if (!response.ok) {
    const fallback =
      response.status === 429
        ? 'Too many verification attempts. Please wait and try again.'
        : 'Invalid verification code.';
    throw await toAdminAuthError(response, fallback);
  }

  return (await response.json()) as AdminTokenPayload;
}

/**
 * Refresh the short-lived access token using the HttpOnly refresh cookie.
 */
export async function refreshAdminSession(signal?: AbortSignal): Promise<AdminTokenPayload | null> {
  const response = await apiFetch(`${API_BASE_URL}/api/admin/auth/refresh`, {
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
    throw await toAdminAuthError(response, 'Unable to restore admin session');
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
  const response = await apiFetch(`${API_BASE_URL}/api/admin/auth/me`, {
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    signal,
  });

  if (!response.ok) {
    throw await toAdminAuthError(response, 'Administrator session expired');
  }

  return (await response.json()) as AdminProfile;
}

/**
 * Clear the HttpOnly refresh cookie on the server.
 */
export async function logoutAdmin(): Promise<void> {
  await apiFetch(`${API_BASE_URL}/api/admin/auth/logout`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
    },
  });
}

export interface AdminSessionSummary {
  id: string;
  createdAt: string;
  lastUsedAt: string;
  deviceLabel: string;
  current: boolean;
}

/**
 * List the signed-in administrator's live sign-in sessions (newest last-used first).
 */
export async function fetchAdminSessions(
  accessToken: string,
  signal?: AbortSignal,
): Promise<AdminSessionSummary[]> {
  const response = await apiFetch(`${API_BASE_URL}/api/admin/auth/sessions`, {
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    signal,
  });

  if (!response.ok) {
    throw await toAdminAuthError(response, 'Unable to load sign-in sessions.');
  }

  const data = (await response.json()) as { sessions?: AdminSessionSummary[] };
  return Array.isArray(data.sessions) ? data.sessions : [];
}

/**
 * Revoke one other live sign-in session owned by the caller.
 */
export async function revokeAdminSession(
  accessToken: string,
  sessionId: string,
): Promise<void> {
  const response = await apiFetch(
    `${API_BASE_URL}/api/admin/auth/sessions/${encodeURIComponent(sessionId)}`,
    {
      method: 'DELETE',
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  if (!response.ok) {
    throw await toAdminAuthError(response, 'Unable to end session.');
  }
}

/**
 * Revoke every other live sign-in session owned by the caller.
 */
export async function revokeOtherAdminSessions(
  accessToken: string,
): Promise<{ revokedCount: number }> {
  const response = await apiFetch(`${API_BASE_URL}/api/admin/auth/sessions/revoke-others`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    throw await toAdminAuthError(response, 'Unable to sign out other devices.');
  }

  return (await response.json()) as { revokedCount: number };
}

/**
 * Fetch the signed-in administrator's two-factor enrolment status.
 */
export async function fetchTwoFactorStatus(
  accessToken: string,
  signal?: AbortSignal,
): Promise<AdminTwoFactorStatus> {
  const response = await apiFetch(`${API_BASE_URL}/api/admin/auth/two-factor`, {
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    signal,
  });
  if (!response.ok) {
    throw await toAdminAuthError(response, 'Unable to load two-factor status.');
  }
  return (await response.json()) as AdminTwoFactorStatus;
}

/**
 * Start or restart two-factor setup (requires current password).
 */
export async function setupTwoFactor(
  accessToken: string,
  password: string,
): Promise<AdminTwoFactorSetupPayload> {
  const response = await apiFetch(`${API_BASE_URL}/api/admin/auth/two-factor/setup`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ password }),
  });
  if (!response.ok) {
    throw await toAdminAuthError(response, 'Unable to start two-factor setup.');
  }
  return (await response.json()) as AdminTwoFactorSetupPayload;
}

/**
 * Confirm two-factor setup with a 6-digit code and receive 10 single-use recovery codes.
 */
export async function confirmTwoFactor(
  accessToken: string,
  code: string,
): Promise<AdminTwoFactorRecoveryCodesPayload> {
  const response = await apiFetch(`${API_BASE_URL}/api/admin/auth/two-factor/confirm`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ code }),
  });
  if (!response.ok) {
    throw await toAdminAuthError(response, 'Invalid verification code.');
  }
  return (await response.json()) as AdminTwoFactorRecoveryCodesPayload;
}

/**
 * Turn off two-factor sign-in with current password and a TOTP or recovery code.
 */
export async function disableTwoFactor(
  accessToken: string,
  password: string,
  code: string,
): Promise<void> {
  const response = await apiFetch(`${API_BASE_URL}/api/admin/auth/two-factor/disable`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ password, code }),
  });
  if (!response.ok) {
    throw await toAdminAuthError(response, 'Unable to turn off two-factor sign-in.');
  }
}

/**
 * Replace all recovery codes with 10 fresh ones (requires current password and live TOTP code).
 */
export async function regenerateRecoveryCodes(
  accessToken: string,
  password: string,
  code: string,
): Promise<AdminTwoFactorRecoveryCodesPayload> {
  const response = await apiFetch(`${API_BASE_URL}/api/admin/auth/two-factor/recovery-codes`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ password, code }),
  });
  if (!response.ok) {
    throw await toAdminAuthError(response, 'Unable to create new recovery codes.');
  }
  return (await response.json()) as AdminTwoFactorRecoveryCodesPayload;
}


/**
 * Change the signed-in administrator's own password. Other devices are signed out.
 */
export async function changeOwnPassword(
  accessToken: string,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const response = await apiFetch(`${API_BASE_URL}/api/admin/auth/password`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ currentPassword, newPassword }),
  });
  if (!response.ok) {
    throw await toAdminAuthError(response, 'Unable to change your password.');
  }
}
