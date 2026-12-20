import { filenameFromContentDisposition } from '../utils/download';
import { adminRequest } from './adminCmsApi';
import { ApiError, apiFetch, readErrorEnvelope } from './apiError';
import { bookingAuthHeaders } from './bookingApi';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

export interface HandbookFile {
  blob: Blob;
  filename: string;
}

async function toFile(response: Response, reference: string): Promise<HandbookFile> {
  return {
    blob: await response.blob(),
    filename: filenameFromContentDisposition(
      response.headers.get('Content-Disposition'),
      `${reference}-travel-handbook.pdf`,
    ),
  };
}

/** The travel handbook of a confirmed booking, for whoever can open the booking pass. */
export async function fetchBookingHandbook(
  publicReference: string,
  auth: { email?: string; token?: string | null },
): Promise<HandbookFile> {
  const response = await apiFetch(
    `${API_BASE_URL}/api/public/bookings/${encodeURIComponent(publicReference)}/handbook.pdf`,
    { headers: { Accept: 'application/pdf', ...bookingAuthHeaders(auth) } },
  );
  if (!response.ok) {
    const { code } = await readErrorEnvelope(response);
    const message =
      response.status === 429
        ? 'You have downloaded several documents in a short time. Please try again in a minute.'
        : response.status === 409
          ? 'The travel handbook is available once your booking is confirmed.'
          : 'We could not prepare your travel handbook right now. Please try again shortly.';
    throw new ApiError(message, response.status, code);
  }
  return toFile(response, publicReference);
}

/** The same handbook, for staff who manage bookings. */
export async function fetchAdminHandbook(
  token: string,
  bookingId: string,
  publicReference: string,
): Promise<HandbookFile> {
  const response = await adminRequest(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/handbook.pdf`,
    token,
    { headers: { Accept: 'application/pdf' } },
    'Unable to download the travel handbook.',
  );
  return toFile(response, publicReference);
}
