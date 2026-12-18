import { adminRequest } from './adminCmsApi';
import type { AdminBatch, AdminBookingSummary } from '../types/admin';
import type {
  AdminBatchRepeatRequest,
  AdminNotificationsListResponse,
  AdminNotificationsReadResponse,
  BookingBulkActionRequest,
  BookingBulkActionResponse,
  BookingNoShowRequest,
  BookingNote,
  BookingPaymentsResponse,
  BookingTimelineEntry,
  BookingTransferRequest,
  OfflineRefundRequest,
  OfflineRefundResponse,
  ReceiptViewUrlResponse,
  StaffTask,
  StaffTaskCreateInput,
  StaffTaskUpdateInput,
  TaskAssigneeOption,
} from '../types/productivity';

async function readJson<T>(
  path: string,
  token: string,
  init: RequestInit = {},
  fallbackError = 'Admin request failed',
): Promise<T> {
  const res = await adminRequest(path, token, init, fallbackError);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** --- Booking productivity --- */

export function transferAdminBooking(
  token: string,
  bookingId: string,
  payload: BookingTransferRequest,
): Promise<AdminBookingSummary> {
  return readJson<AdminBookingSummary>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/transfer`,
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to transfer booking.',
  );
}

export function setAdminTravelerNoShow(
  token: string,
  bookingId: string,
  payload: BookingNoShowRequest,
): Promise<AdminBookingSummary> {
  return readJson<AdminBookingSummary>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/no-show`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update no-show status.',
  );
}

export function recordAdminOfflineRefund(
  token: string,
  bookingId: string,
  payload: OfflineRefundRequest,
  idempotencyKey: string,
): Promise<OfflineRefundResponse> {
  return readJson<OfflineRefundResponse>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/offline-refund`,
    token,
    {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(payload),
    },
    'Unable to record offline refund.',
  );
}

export function runBulkBookingAction(
  token: string,
  payload: BookingBulkActionRequest,
): Promise<BookingBulkActionResponse> {
  return readJson<BookingBulkActionResponse>(
    '/api/admin/bookings/bulk',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to run bulk action.',
  );
}

export function fetchBookingNotes(
  token: string,
  bookingId: string,
  signal?: AbortSignal,
): Promise<BookingNote[]> {
  return readJson<BookingNote[]>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/notes`,
    token,
    { signal },
    'Unable to load booking notes.',
  );
}

export function createBookingNote(
  token: string,
  bookingId: string,
  body: string,
): Promise<BookingNote> {
  return readJson<BookingNote>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/notes`,
    token,
    { method: 'POST', body: JSON.stringify({ body }) },
    'Unable to save note.',
  );
}

export function fetchBookingTimeline(
  token: string,
  bookingId: string,
  signal?: AbortSignal,
): Promise<BookingTimelineEntry[]> {
  return readJson<BookingTimelineEntry[]>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/timeline`,
    token,
    { signal },
    'Unable to load booking timeline.',
  );
}

export function fetchBookingPayments(
  token: string,
  bookingId: string,
  signal?: AbortSignal,
): Promise<BookingPaymentsResponse> {
  return readJson<BookingPaymentsResponse>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/payments`,
    token,
    { signal },
    'Unable to load payments.',
  );
}

export async function downloadBookingReceiptPdf(
  token: string,
  bookingId: string,
): Promise<Blob> {
  const res = await adminRequest(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/receipt.pdf`,
    token,
    { headers: { Accept: 'application/pdf' } },
    'Unable to download receipt.',
  );
  return res.blob();
}

/** --- Repeat batches --- */

export function repeatAdminBatches(
  token: string,
  payload: AdminBatchRepeatRequest,
): Promise<AdminBatch[]> {
  return readJson<AdminBatch[]>(
    '/api/admin/batches/repeat',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to create repeated batches.',
  );
}

/** --- Expense receipt --- */

export function fetchFinanceEntryReceiptUrl(
  token: string,
  entryId: string,
): Promise<ReceiptViewUrlResponse> {
  return readJson<ReceiptViewUrlResponse>(
    `/api/admin/finance/entries/${encodeURIComponent(entryId)}/receipt-url`,
    token,
    {},
    'Unable to open receipt.',
  );
}

/** --- Staff tasks --- */

export function fetchTaskAssignees(
  token: string,
  signal?: AbortSignal,
): Promise<TaskAssigneeOption[]> {
  return readJson<TaskAssigneeOption[]>(
    '/api/admin/tasks/assignees',
    token,
    { signal },
    'Unable to load staff assignees.',
  );
}

export function fetchStaffTasks(
  token: string,
  opts: { scope?: 'mine' | 'all'; status?: 'open' | 'done' | null } = {},
  signal?: AbortSignal,
): Promise<StaffTask[]> {
  const params = new URLSearchParams();
  if (opts.scope) params.set('scope', opts.scope);
  if (opts.status) params.set('status', opts.status);
  const qs = params.toString();
  return readJson<StaffTask[]>(
    `/api/admin/tasks${qs ? `?${qs}` : ''}`,
    token,
    { signal },
    'Unable to load tasks.',
  );
}

export function createStaffTask(
  token: string,
  payload: StaffTaskCreateInput,
): Promise<StaffTask> {
  return readJson<StaffTask>(
    '/api/admin/tasks',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to create task.',
  );
}

export function updateStaffTask(
  token: string,
  taskId: string,
  payload: StaffTaskUpdateInput,
): Promise<StaffTask> {
  return readJson<StaffTask>(
    `/api/admin/tasks/${encodeURIComponent(taskId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update task.',
  );
}

export function deleteStaffTask(token: string, taskId: string): Promise<void> {
  return readJson<void>(
    `/api/admin/tasks/${encodeURIComponent(taskId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete task.',
  );
}

/** --- Notifications --- */

export function fetchAdminNotifications(
  token: string,
  limit = 20,
  signal?: AbortSignal,
): Promise<AdminNotificationsListResponse> {
  return readJson<AdminNotificationsListResponse>(
    `/api/admin/notifications?limit=${encodeURIComponent(String(limit))}`,
    token,
    { signal },
    'Unable to load notifications.',
  );
}

export function markAdminNotificationsRead(
  token: string,
  payload: { ids?: string[]; all?: boolean },
): Promise<AdminNotificationsReadResponse> {
  return readJson<AdminNotificationsReadResponse>(
    '/api/admin/notifications/read',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to mark notifications as read.',
  );
}
