export type OfflineRefundMethod = 'CASH' | 'UPI' | 'BANK_TRANSFER';

export interface BookingTransferRequest {
  targetBatchId: string;
  reason: string;
}

export interface BookingNoShowRequest {
  travelerId: string;
  noShow: boolean;
}

export interface OfflineRefundRequest {
  amountInr: string;
  method: OfflineRefundMethod;
  reference?: string | null;
  reason: string;
  /** Returns money for this cancellation; the rest of the group keeps its seats. */
  cancellationId?: string | null;
  /** The travellers are still coming, so their seats stay. */
  keepSeats?: boolean;
}

export interface OfflineRefundResponse {
  bookingId: string;
  bookingStatus: string;
  refundedPaise: number;
  refundIds: string[];
  idempotentReplay: boolean;
}

export type BookingBulkAction = 'check_in' | 'permit_taken' | 'permit_pending';

export interface BookingBulkActionRequest {
  action: BookingBulkAction;
  bookingIds: string[];
}

export interface BookingBulkItemResult {
  id: string;
  ok: boolean;
  error: string | null;
}

export interface BookingBulkActionResponse {
  results: BookingBulkItemResult[];
}

export interface BookingNote {
  id: string;
  bookingId: string;
  authorAdminId: string | null;
  authorName: string | null;
  body: string;
  createdAt: string;
}

export type BookingTimelineKind = 'status' | 'payment' | 'refund' | 'note' | 'audit' | string;

export interface BookingTimelineEntry {
  at: string;
  kind: BookingTimelineKind;
  title: string;
  actor: string | null;
}

export interface BookingPaymentLine {
  id: string;
  purpose: string;
  provider: string;
  amountPaise: number;
  capturedAt: string;
  isOffline?: boolean;
  hasProof?: boolean;
}

export interface BookingRefundLine {
  id: string;
  status: string;
  offline: boolean;
  /** Null for trek leaders, who may not see refund amounts. */
  amountPaise: number | null;
  at: string;
}

export interface BookingPaymentsResponse {
  payments: BookingPaymentLine[];
  refunds: BookingRefundLine[];
  offlineRefundablePaise: number;
}

export interface AdminBatchRepeatRequest {
  sourceBatchId: string;
  startDates: string[];
  codePrefix: string;
}

export interface ReceiptViewUrlResponse {
  viewUrl: string;
  expiresInSeconds: number;
}

export type TaskStatus = 'OPEN' | 'IN_PROGRESS' | 'DONE';
export type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface StaffTask {
  id: string;
  title: string;
  details: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  assigneeAdminId: string | null;
  assigneeName: string | null;
  createdByAdminId: string | null;
  createdByName: string | null;
  batchId: string | null;
  bookingId: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StaffTaskCreateInput {
  title: string;
  details?: string | null;
  priority?: TaskPriority;
  dueDate?: string | null;
  assigneeAdminId?: string | null;
  batchId?: string | null;
  bookingId?: string | null;
}

export interface StaffTaskUpdateInput {
  title?: string | null;
  details?: string | null;
  status?: TaskStatus | null;
  priority?: TaskPriority | null;
  dueDate?: string | null;
  assigneeAdminId?: string | null;
}

export interface TaskAssigneeOption {
  id: string;
  fullName: string;
  role: string;
}

export interface AdminNotification {
  id: string;
  kind: string;
  title: string;
  tab: string;
  batchId: string | null;
  taskId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface AdminNotificationsListResponse {
  unread: number;
  items: AdminNotification[];
}

export interface AdminNotificationsReadResponse {
  unread: number;
}
