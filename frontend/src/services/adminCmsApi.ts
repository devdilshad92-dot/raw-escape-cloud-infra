import { AdminAuthError } from './adminAuthApi';
import { apiFetch, toApiError } from './apiError';
import type {
  AdminBatch,
  AdminBatchFinanceResponse,
  AdminWaitlistEntry,
  BalancePaymentInput,
  AdminBatchCreateInput,
  AdminBatchUpdateInput,
  AdminBookingRosterUpdateInput,
  AdminBookingStatusUpdateInput,
  AdminBookingSummary,
  AdminCategory,
  AdminCategoryCreateInput,
  AdminCategoryUpdateInput,
  AdminFinancePnlResponse,
  AdminForestPermitUpdateInput,
  AdminFinanceEntry,
  AdminFinanceEntryCreateInput,
  AdminFinanceEntryUpdateInput,
  AdminOfflineBookingCreateInput,
  AdminPromoCode,
  AdminPromoCodeCreateInput,
  AdminPromoCodeUpdateInput,
  AdminRecordPaymentInput,
  AdminRefundResponse,
  AdminFaq,
  AdminLead,
  AdminLeadFilters,
  AdminLeadUpdateInput,
  CarouselImageUpload,
  AdminFaqCreateInput,
  AdminFaqUpdateInput,
  AdminReview,
  AdminReviewCreateInput,
  AdminReviewUpdateInput,
  AdminSettingsPayload,
  AdminSettingsRecord,
  AdminSocialGalleryItem,
  AdminSocialGalleryItemCreateInput,
  AdminSocialGalleryItemUpdateInput,
  AdminTelemetry,
  AdminTrip,
  AdminTripCreateInput,
  AdminTripQuestion,
  AdminTripQuestionUpdateInput,
  AdminTripUpdateInput,
  AuditLogEntry,
  OnlineBookingStatus,
  PauseFlags,
  PresignedUploadInput,
  PresignedUploadResponse,
  RefundCreateInput,
  AdminRoleOption,
  AdminStaffCreateInput,
  AdminStaffMember,
  AdminStaffUpdateInput,
  AdminBatchCoordinatorResult,
  AdminCoordinatorOption,
  StaffPayrollLine,
  StaffPayrollResponse,
} from '../types/admin';
import { notifyAdminSessionInvalid } from './adminSession';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

/**
 * Authenticated admin request that returns the raw response once it is OK. Use it for
 * non-JSON bodies (PDF, HTML); JSON endpoints go through `adminFetch`.
 */
export async function adminRequest(
  path: string,
  accessToken: string,
  init: RequestInit = {},
  fallbackError = 'Admin request failed',
): Promise<Response> {
  const response = await apiFetch(`${API_BASE_URL}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`,
      // Multipart bodies need the browser to set the boundary itself.
      ...(init.body && !(init.body instanceof FormData)
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...(init.headers ?? {}),
    },
  });

  if (!response.ok) {
    if (response.status === 401) {
      // Expired or revoked access token: let the auth provider refresh or end the session.
      notifyAdminSessionInvalid();
    }
    const error = await toApiError(response, fallbackError);
    throw new AdminAuthError(error.message, error.status, error.code);
  }

  return response;
}

async function adminFetch<T>(
  path: string,
  accessToken: string,
  init: RequestInit = {},
  fallbackError = 'Admin request failed',
): Promise<T> {
  const response = await adminRequest(path, accessToken, init, fallbackError);

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

/** Site Settings & Landing Page Builder */
export function fetchAdminSettings(token: string, signal?: AbortSignal): Promise<AdminSettingsRecord> {
  return adminFetch<AdminSettingsRecord>(
    '/api/admin/settings',
    token,
    { signal },
    'Unable to load site settings',
  );
}

export function updateAdminSettings(
  token: string,
  payload: AdminSettingsPayload,
): Promise<AdminSettingsRecord> {
  return adminFetch<AdminSettingsRecord>(
    '/api/admin/settings',
    token,
    { method: 'PUT', body: JSON.stringify(payload) },
    'Unable to update site settings',
  );
}

export function fetchOnlineBookingStatus(
  token: string,
  signal?: AbortSignal,
): Promise<OnlineBookingStatus> {
  return adminFetch<OnlineBookingStatus>(
    '/api/admin/online-booking',
    token,
    { signal },
    'Unable to load online booking status',
  );
}

export function updateOnlineBookingStatus(
  token: string,
  status: OnlineBookingStatus,
): Promise<OnlineBookingStatus> {
  return adminFetch<OnlineBookingStatus>(
    '/api/admin/online-booking',
    token,
    { method: 'PUT', body: JSON.stringify(status) },
    'Unable to update online booking status',
  );
}

export function updatePauses(
  token: string,
  changes: Partial<PauseFlags>,
): Promise<OnlineBookingStatus> {
  return adminFetch<OnlineBookingStatus>(
    '/api/admin/online-booking/pauses',
    token,
    { method: 'PATCH', body: JSON.stringify(changes) },
    'Unable to change the pause',
  );
}

/** Social Gallery photos */
export function fetchAdminSocialGalleryItems(
  token: string,
  signal?: AbortSignal,
): Promise<AdminSocialGalleryItem[]> {
  return adminFetch<AdminSocialGalleryItem[]>(
    '/api/admin/social-gallery',
    token,
    { signal },
    'Unable to load gallery photos',
  );
}

export function createAdminSocialGalleryItem(
  token: string,
  payload: AdminSocialGalleryItemCreateInput,
): Promise<AdminSocialGalleryItem> {
  return adminFetch<AdminSocialGalleryItem>(
    '/api/admin/social-gallery',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to add gallery photo',
  );
}

export function updateAdminSocialGalleryItem(
  token: string,
  itemId: string,
  payload: AdminSocialGalleryItemUpdateInput,
): Promise<AdminSocialGalleryItem> {
  return adminFetch<AdminSocialGalleryItem>(
    `/api/admin/social-gallery/${encodeURIComponent(itemId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update gallery photo',
  );
}

export function deleteAdminSocialGalleryItem(token: string, itemId: string): Promise<void> {
  return adminFetch<void>(
    `/api/admin/social-gallery/${encodeURIComponent(itemId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete gallery photo',
  );
}

/** Traveller reviews */
export function fetchAdminReviews(token: string, signal?: AbortSignal): Promise<AdminReview[]> {
  return adminFetch<AdminReview[]>('/api/admin/reviews', token, { signal }, 'Unable to load reviews');
}

export function createAdminReview(
  token: string,
  payload: AdminReviewCreateInput,
): Promise<AdminReview> {
  return adminFetch<AdminReview>(
    '/api/admin/reviews',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to add review',
  );
}

export function updateAdminReview(
  token: string,
  reviewId: string,
  payload: AdminReviewUpdateInput,
): Promise<AdminReview> {
  return adminFetch<AdminReview>(
    `/api/admin/reviews/${encodeURIComponent(reviewId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update review',
  );
}

export function deleteAdminReview(token: string, reviewId: string): Promise<void> {
  return adminFetch<void>(
    `/api/admin/reviews/${encodeURIComponent(reviewId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete review',
  );
}

/** FAQs */
export function fetchAdminFaqs(token: string, signal?: AbortSignal): Promise<AdminFaq[]> {
  return adminFetch<AdminFaq[]>('/api/admin/faqs', token, { signal }, 'Unable to load FAQs');
}

export function createAdminFaq(token: string, payload: AdminFaqCreateInput): Promise<AdminFaq> {
  return adminFetch<AdminFaq>(
    '/api/admin/faqs',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to add FAQ',
  );
}

export function updateAdminFaq(
  token: string,
  faqId: string,
  payload: AdminFaqUpdateInput,
): Promise<AdminFaq> {
  return adminFetch<AdminFaq>(
    `/api/admin/faqs/${encodeURIComponent(faqId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update FAQ',
  );
}

export function deleteAdminFaq(token: string, faqId: string): Promise<void> {
  return adminFetch<void>(
    `/api/admin/faqs/${encodeURIComponent(faqId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete FAQ',
  );
}

/** Categories */
export function fetchAdminCategories(token: string, signal?: AbortSignal): Promise<AdminCategory[]> {
  return adminFetch<AdminCategory[]>(
    '/api/admin/categories',
    token,
    { signal },
    'Unable to load categories',
  );
}

export function createAdminCategory(
  token: string,
  payload: AdminCategoryCreateInput,
): Promise<AdminCategory> {
  return adminFetch<AdminCategory>(
    '/api/admin/categories',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to create category',
  );
}

export function updateAdminCategory(
  token: string,
  categoryId: string,
  payload: AdminCategoryUpdateInput,
): Promise<AdminCategory> {
  return adminFetch<AdminCategory>(
    `/api/admin/categories/${encodeURIComponent(categoryId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update category',
  );
}

export function deleteAdminCategory(token: string, categoryId: string): Promise<void> {
  return adminFetch<void>(
    `/api/admin/categories/${encodeURIComponent(categoryId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete category',
  );
}

/** Trips */
export function fetchAdminTrips(token: string, signal?: AbortSignal): Promise<AdminTrip[]> {
  return adminFetch<AdminTrip[]>('/api/admin/trips', token, { signal }, 'Unable to load trips');
}

export function createAdminTrip(token: string, payload: AdminTripCreateInput): Promise<AdminTrip> {
  return adminFetch<AdminTrip>(
    '/api/admin/trips',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to create trip',
  );
}

export function updateAdminTrip(
  token: string,
  tripId: string,
  payload: AdminTripUpdateInput,
): Promise<AdminTrip> {
  return adminFetch<AdminTrip>(
    `/api/admin/trips/${encodeURIComponent(tripId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update trip',
  );
}

export function deleteAdminTrip(token: string, tripId: string): Promise<void> {
  return adminFetch<void>(
    `/api/admin/trips/${encodeURIComponent(tripId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete trip',
  );
}

/** Batches */
export function fetchAdminBatches(
  token: string,
  tripId?: string,
  signal?: AbortSignal,
): Promise<AdminBatch[]> {
  const qs = tripId ? `?trip_id=${encodeURIComponent(tripId)}` : '';
  return adminFetch<AdminBatch[]>(
    `/api/admin/batches${qs}`,
    token,
    { signal },
    'Unable to load batches',
  );
}

export function createAdminBatch(token: string, payload: AdminBatchCreateInput): Promise<AdminBatch> {
  return adminFetch<AdminBatch>(
    '/api/admin/batches',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to create batch',
  );
}

export function updateAdminBatch(
  token: string,
  batchId: string,
  payload: AdminBatchUpdateInput,
): Promise<AdminBatch> {
  return adminFetch<AdminBatch>(
    `/api/admin/batches/${encodeURIComponent(batchId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update batch',
  );
}

interface BookingFilters {
  tripId?: string;
  batchId?: string;
  status?: string;
  source?: string;
  search?: string;
}

/** Filters go in the request body so typed names and phones never reach access logs. */
function bookingFilterBody(params: BookingFilters): string {
  return JSON.stringify({
    tripId: params.tripId || null,
    batchId: params.batchId || null,
    status: params.status && params.status !== 'ALL' ? params.status : null,
    source: params.source && params.source !== 'ALL' ? params.source : null,
    search: params.search?.trim() || null,
  });
}

/** Bookings & Refunds */
export function fetchAdminBookings(
  token: string,
  params: BookingFilters = {},
  signal?: AbortSignal,
): Promise<AdminBookingSummary[]> {
  return adminFetch<AdminBookingSummary[]>(
    '/api/admin/bookings/search',
    token,
    { method: 'POST', body: bookingFilterBody(params), signal },
    'Unable to load bookings',
  );
}

export function createAdminOfflineBooking(
  token: string,
  payload: AdminOfflineBookingCreateInput,
  idempotencyKey?: string,
): Promise<AdminBookingSummary> {
  return adminFetch<AdminBookingSummary>(
    '/api/admin/bookings/offline',
    token,
    {
      method: 'POST',
      body: JSON.stringify(payload),
      ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
    },
    'Unable to create offline booking',
  );
}

export function recordAdminOfflinePayment(
  token: string,
  bookingId: string,
  payload: AdminRecordPaymentInput,
): Promise<AdminBookingSummary> {
  return adminFetch<AdminBookingSummary>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/record-payment`,
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to record offline payment',
  );
}

export function toggleAdminBookingCheckIn(
  token: string,
  bookingId: string,
  checkedIn: boolean,
  travelerId?: string,
  occurredAt?: string,
  signal?: AbortSignal,
): Promise<AdminBookingSummary> {
  const body: { checkedIn: boolean; travelerId?: string; occurredAt?: string } = { checkedIn };
  if (travelerId) body.travelerId = travelerId;
  if (occurredAt) body.occurredAt = occurredAt;
  return adminFetch<AdminBookingSummary>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/check-in`,
    token,
    { method: 'PATCH', body: JSON.stringify(body), signal },
    'Unable to update check-in status',
  );
}

export async function downloadBookingsExport(
  token: string,
  format: 'xlsx' | 'pdf',
  params: BookingFilters = {},
): Promise<Blob> {
  const res = await adminRequest(
    `/api/admin/bookings/export.${format}`,
    token,
    { method: 'POST', body: bookingFilterBody(params), headers: { Accept: format === 'pdf' ? 'application/pdf' : '*/*' } },
    `Unable to export ${format.toUpperCase()}`,
  );
  return await res.blob();
}

export function updateAdminBookingStatus(
  token: string,
  bookingId: string,
  payload: AdminBookingStatusUpdateInput,
): Promise<AdminBookingSummary> {
  return adminFetch<AdminBookingSummary>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/status`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update booking status',
  );
}

/** Reuse `idempotencyKey` when retrying the same refund, so it can never be sent twice. */
export function initiateAdminRefund(
  token: string,
  bookingId: string,
  payload: RefundCreateInput,
  idempotencyKey: string,
): Promise<AdminRefundResponse> {
  return adminFetch<AdminRefundResponse>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/refund`,
    token,
    {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(payload),
    },
    'Unable to initiate refund',
  );
}

/** Record an advance booking's balance collected outside Razorpay (cash, UPI, bank transfer). */
export function recordAdminBalancePayment(
  token: string,
  bookingId: string,
  payload: BalancePaymentInput,
): Promise<AdminBookingSummary> {
  return adminFetch<AdminBookingSummary>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/balance-payment`,
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to record the balance payment',
  );
}

/** S3 Presigned Upload Pipeline */
export function requestPresignedUploadUrl(
  token: string,
  payload: PresignedUploadInput,
): Promise<PresignedUploadResponse> {
  return adminFetch<PresignedUploadResponse>(
    '/api/admin/upload-url',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to authorize media upload',
  );
}

export async function uploadFileToS3PresignedUrl(
  uploadUrl: string,
  file: File,
): Promise<void> {
  const response = await apiFetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
    },
    body: file,
  });

  if (!response.ok) {
    throw new Error(`Direct S3 upload failed (HTTP ${response.status}).`);
  }
}

/** Admin Telemetry & Audit Logs */
export function fetchAdminTelemetry(token: string, signal?: AbortSignal): Promise<AdminTelemetry> {
  return adminFetch<AdminTelemetry>(
    '/api/system/telemetry',
    token,
    { signal },
    'Unable to load system telemetry',
  );
}

export function fetchAuditLogs(
  token: string,
  limit = 50,
  signal?: AbortSignal,
): Promise<AuditLogEntry[]> {
  return adminFetch<AuditLogEntry[]>(
    `/api/admin/audit-logs?limit=${limit}`,
    token,
    { signal },
    'Unable to load audit logs',
  );
}

/** Promo codes (operations and finance) */
export function fetchAdminPromoCodes(token: string, signal?: AbortSignal): Promise<AdminPromoCode[]> {
  return adminFetch<AdminPromoCode[]>(
    '/api/admin/promo-codes',
    token,
    { signal },
    'Unable to load promo codes',
  );
}

export function createAdminPromoCode(
  token: string,
  payload: AdminPromoCodeCreateInput,
): Promise<AdminPromoCode> {
  return adminFetch<AdminPromoCode>(
    '/api/admin/promo-codes',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to create promo code',
  );
}

export function updateAdminPromoCode(
  token: string,
  promoId: string,
  payload: AdminPromoCodeUpdateInput,
): Promise<AdminPromoCode> {
  return adminFetch<AdminPromoCode>(
    `/api/admin/promo-codes/${encodeURIComponent(promoId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update promo code',
  );
}

export function deleteAdminPromoCode(token: string, promoId: string): Promise<void> {
  return adminFetch<void>(
    `/api/admin/promo-codes/${encodeURIComponent(promoId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete promo code',
  );
}

/** Sold-out batch waitlist (Operations / Super Admin). */
export function fetchAdminWaitlist(
  token: string,
  signal?: AbortSignal,
): Promise<AdminWaitlistEntry[]> {
  return adminFetch<AdminWaitlistEntry[]>(
    '/api/admin/waitlist',
    token,
    { method: 'GET', signal },
    'Unable to load the waitlist',
  );
}

export function deleteAdminWaitlistEntry(token: string, entryId: string): Promise<void> {
  return adminFetch<void>(
    `/api/admin/waitlist/${encodeURIComponent(entryId)}`,
    token,
    { method: 'DELETE' },
    'Unable to remove the waitlist entry',
  );
}

/** Trek Community Q&A moderation (Content / Operations / Super Admin). */
export function fetchAdminQuestions(
  token: string,
  filters: { status?: string; tripId?: string } = {},
  signal?: AbortSignal,
): Promise<AdminTripQuestion[]> {
  const qs = new URLSearchParams();
  if (filters.status) qs.set('status', filters.status);
  if (filters.tripId) qs.set('tripId', filters.tripId);
  const query = qs.toString();
  return adminFetch<AdminTripQuestion[]>(
    `/api/admin/questions${query ? `?${query}` : ''}`,
    token,
    { method: 'GET', signal },
    'Unable to load community questions',
  );
}

export function updateAdminQuestion(
  token: string,
  questionId: string,
  payload: AdminTripQuestionUpdateInput,
): Promise<AdminTripQuestion> {
  return adminFetch<AdminTripQuestion>(
    `/api/admin/questions/${encodeURIComponent(questionId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update community question',
  );
}

export function deleteAdminQuestion(token: string, questionId: string): Promise<void> {
  return adminFetch<void>(
    `/api/admin/questions/${encodeURIComponent(questionId)}`,
    token,
    { method: 'DELETE' },
    'Unable to remove community question',
  );
}

/** Direct carousel photo upload: the API strips EXIF, auto-orients, resizes and stores WebP. */
export function uploadCarouselImage(token: string, file: File): Promise<CarouselImageUpload> {
  const body = new FormData();
  body.append('file', file);
  return adminFetch<CarouselImageUpload>(
    '/api/admin/uploads/carousel-image',
    token,
    { method: 'POST', body },
    'Unable to upload the photo',
  );
}

function leadFilterBody(filters: AdminLeadFilters): string {
  return JSON.stringify({
    ...(filters.sourceChannel ? { sourceChannel: filters.sourceChannel } : {}),
    score: filters.score || null,
    status: filters.status || null,
    search: filters.search?.trim() || null,
    assignee: filters.assignee || null,
    followUp: filters.followUp || null,
  });
}

/** Enquiry leads (Operations / Super Admin). */
export function fetchAdminLeads(
  token: string,
  filters: AdminLeadFilters = {},
  signal?: AbortSignal,
): Promise<AdminLead[]> {
  return adminFetch<AdminLead[]>(
    '/api/admin/leads/search',
    token,
    { method: 'POST', body: leadFilterBody(filters), signal },
    'Unable to load leads',
  );
}

export function updateAdminLead(
  token: string,
  leadId: string,
  payload: AdminLeadUpdateInput,
): Promise<AdminLead> {
  return adminFetch<AdminLead>(
    `/api/admin/leads/${encodeURIComponent(leadId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update the lead',
  );
}

export async function exportAdminLeads(token: string, filters: AdminLeadFilters = {}): Promise<Blob> {
  const response = await adminRequest(
    '/api/admin/leads/export.xlsx',
    token,
    { method: 'POST', body: leadFilterBody(filters) },
    'Unable to export leads',
  );
  return await response.blob();
}

export function toggleAdminForestPermit(
  token: string,
  bookingId: string,
  payload: AdminForestPermitUpdateInput,
): Promise<AdminBookingSummary> {
  return adminFetch<AdminBookingSummary>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/forest-permit`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update forest permit status',
  );
}

export function updateAdminBookingRoster(
  token: string,
  bookingId: string,
  payload: AdminBookingRosterUpdateInput,
): Promise<AdminBookingSummary> {
  return adminFetch<AdminBookingSummary>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/roster`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update traveler roster',
  );
}

export function fetchAdminFinancePnl(
  token: string,
  month?: string,
  signal?: AbortSignal,
): Promise<AdminFinancePnlResponse> {
  const qs = month ? `?month=${encodeURIComponent(month)}` : '';
  return adminFetch<AdminFinancePnlResponse>(
    `/api/admin/finance/pnl${qs}`,
    token,
    { signal },
    'Unable to load batch expense & monthly P&L summary',
  );
}

export function fetchAdminBatchFinance(
  token: string,
  batchId: string,
  signal?: AbortSignal,
): Promise<AdminBatchFinanceResponse> {
  return adminFetch<AdminBatchFinanceResponse>(
    `/api/admin/finance/batches/${encodeURIComponent(batchId)}`,
    token,
    { signal },
    'Unable to load batch profit & expenses',
  );
}

export function createAdminFinanceEntry(
  token: string,
  payload: AdminFinanceEntryCreateInput,
): Promise<AdminFinanceEntry> {
  return adminFetch<AdminFinanceEntry>(
    '/api/admin/finance/entries',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to save entry',
  );
}

export function updateAdminFinanceEntry(
  token: string,
  entryId: string,
  payload: AdminFinanceEntryUpdateInput,
): Promise<AdminFinanceEntry> {
  return adminFetch<AdminFinanceEntry>(
    `/api/admin/finance/entries/${encodeURIComponent(entryId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update entry',
  );
}

export function deleteAdminFinanceEntry(token: string, entryId: string): Promise<void> {
  return adminFetch<void>(
    `/api/admin/finance/entries/${encodeURIComponent(entryId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete entry',
  );
}

export function fetchAdminReferralSources(
  token: string,
  signal?: AbortSignal,
): Promise<string[]> {
  return adminFetch<string[]>(
    '/api/admin/bookings/referral-sources',
    token,
    { signal },
    'Unable to load referral sources',
  );
}

/** Short-lived presigned GET URL for a traveller's private ID photo (Ops / Super Admin). */
export function fetchTravelerIdPhotoUrl(
  token: string,
  bookingId: string,
  travelerId: string,
): Promise<{ viewUrl: string; expiresInSeconds: number }> {
  return adminFetch<{ viewUrl: string; expiresInSeconds: number }>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/travelers/${encodeURIComponent(travelerId)}/id-photo-url`,
    token,
    { method: 'GET' },
    'Unable to open the ID photo',
  );
}

export function fetchAdminRoleOptions(token: string, signal?: AbortSignal): Promise<AdminRoleOption[]> {
  return adminFetch<AdminRoleOption[]>('/api/admin/team/roles', token, { signal }, 'Unable to load roles');
}

export function fetchAdminTeam(token: string, signal?: AbortSignal): Promise<AdminStaffMember[]> {
  return adminFetch<AdminStaffMember[]>('/api/admin/team', token, { signal }, 'Unable to load the team');
}

export function createAdminStaff(token: string, input: AdminStaffCreateInput): Promise<AdminStaffMember> {
  return adminFetch<AdminStaffMember>(
    '/api/admin/team',
    token,
    { method: 'POST', body: JSON.stringify(input) },
    'Unable to add the staff member',
  );
}

export function updateAdminStaff(
  token: string,
  staffId: string,
  input: AdminStaffUpdateInput,
): Promise<AdminStaffMember> {
  return adminFetch<AdminStaffMember>(
    `/api/admin/team/${encodeURIComponent(staffId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(input) },
    'Unable to update the staff member',
  );
}

export function resetAdminStaffTwoFactor(
  token: string,
  staffId: string,
): Promise<AdminStaffMember> {
  return adminFetch<AdminStaffMember>(
    `/api/admin/team/${encodeURIComponent(staffId)}/reset-two-factor`,
    token,
    { method: 'POST' },
    'Unable to reset two-factor sign-in',
  );
}

export function fetchAdminStaffPayroll(
  token: string,
  month: string,
  signal?: AbortSignal,
): Promise<StaffPayrollResponse> {
  return adminFetch<StaffPayrollResponse>(
    `/api/admin/team/payroll?month=${encodeURIComponent(month)}`,
    token,
    { signal },
    'Unable to load payroll',
  );
}

export function recordAdminStaffPayout(
  token: string,
  staffId: string,
  month: string,
): Promise<StaffPayrollLine> {
  return adminFetch<StaffPayrollLine>(
    `/api/admin/team/${encodeURIComponent(staffId)}/payouts`,
    token,
    { method: 'POST', body: JSON.stringify({ month }) },
    'Unable to record the payout',
  );
}

export function fetchAdminBatchCoordinators(
  token: string,
  signal?: AbortSignal,
): Promise<AdminCoordinatorOption[]> {
  return adminFetch<AdminCoordinatorOption[]>(
    '/api/admin/batches/coordinators',
    token,
    { signal },
    'Unable to load coordinators',
  );
}

export function assignAdminBatchCoordinator(
  token: string,
  batchId: string,
  coordinatorAdminId: string | null,
): Promise<AdminBatchCoordinatorResult> {
  return adminFetch<AdminBatchCoordinatorResult>(
    `/api/admin/batches/${encodeURIComponent(batchId)}/coordinator`,
    token,
    { method: 'PUT', body: JSON.stringify({ coordinatorAdminId }) },
    'Unable to assign the coordinator',
  );
}

export function saveDeskEnquiry(token: string, input: {
  fullName: string;
  phone: string;
  sourceChannel: 'INSTAGRAM' | 'WHATSAPP';
  interestedTripSlug: string | null;
  preferredMonth: number | null;
  groupSize: string | null;
  organization?: string | null;
  organizationType?: 'COLLEGE' | 'COMPANY' | null;
  headcount?: number | null;
}): Promise<AdminLead> {
  return adminFetch<AdminLead>(
    '/api/admin/leads/dm',
    token,
    { method: 'POST', body: JSON.stringify(input) },
    'Unable to save the enquiry',
  );
}
