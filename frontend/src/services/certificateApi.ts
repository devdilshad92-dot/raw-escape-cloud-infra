import type { CertificateVerification } from '../types/certificate';
import { filenameFromContentDisposition } from '../utils/download';
import { ApiError, apiFetch, readErrorEnvelope, toApiError } from './apiError';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

export interface CertificateFile {
  blob: Blob;
  filename: string;
}

/**
 * Download every traveller's completion certificate for a COMPLETED booking. Uses the same
 * signed lookup token or email as the booking pass.
 */
export async function fetchBookingCertificate(
  publicReference: string,
  auth: { email?: string; token?: string | null },
): Promise<CertificateFile> {
  const query = new URLSearchParams();
  if (auth.token) query.set('token', auth.token);
  if (auth.email) query.set('email', auth.email);
  const response = await apiFetch(
    `${API_BASE_URL}/api/public/bookings/${encodeURIComponent(publicReference)}/certificate.pdf?${query}`,
    { headers: { Accept: 'application/pdf' } },
  );
  if (!response.ok) {
    const { code } = await readErrorEnvelope(response);
    const message =
      response.status === 429
        ? 'You have downloaded several documents in a short time. Please try again in a minute.'
        : response.status === 409
          ? 'Certificates are available once your trek is marked completed.'
          : 'We could not prepare your certificate right now. Please try again shortly.';
    throw new ApiError(message, response.status, code);
  }
  return {
    blob: await response.blob(),
    filename: filenameFromContentDisposition(
      response.headers.get('Content-Disposition'),
      `${publicReference}-completion-certificate.pdf`,
    ),
  };
}

/** Look up a certificate by its verification code (case-insensitive). */
export async function verifyCertificate(
  code: string,
  signal?: AbortSignal,
): Promise<CertificateVerification> {
  const response = await apiFetch(
    `${API_BASE_URL}/api/public/certificates/${encodeURIComponent(code)}`,
    { headers: { Accept: 'application/json' }, signal },
  );
  if (!response.ok) {
    throw await toApiError(response, 'Unable to verify this certificate');
  }
  return (await response.json()) as CertificateVerification;
}
