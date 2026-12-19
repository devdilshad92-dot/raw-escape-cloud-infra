export interface StaffTimeOff {
  id: string;
  adminUserId: string;
  adminName?: string | null;
  startDate: string;
  endDate: string;
  note: string | null;
  createdByAdminId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StaffTimeOffCreateInput {
  startDate: string;
  endDate: string;
  note?: string | null;
}

export interface StaffTimeOffManagerCreateInput extends StaffTimeOffCreateInput {
  adminUserId: string;
}

export interface CoordinatorDepartureItem {
  batchId: string;
  batchCode: string;
  tripTitle: string;
  startDate: string;
  endDate: string;
  status: string;
}

export interface StaffAvailabilityRow {
  adminUserId: string;
  fullName: string;
  role: string;
  timeOff: StaffTimeOff[];
  departures: CoordinatorDepartureItem[];
}

export interface AvailabilityBoardResponse {
  fromDate: string;
  toDate: string;
  staff: StaffAvailabilityRow[];
}

export type CoordinatorWarningKind = 'overlap_batch' | 'time_off';

export interface CoordinatorWarning {
  kind: CoordinatorWarningKind;
  message: string;
  startDate: string;
  endDate: string;
  otherBatchId?: string | null;
  otherBatchCode?: string | null;
  otherTripTitle?: string | null;
  timeOffId?: string | null;
}

export type ReimbursementMethod = 'CASH' | 'UPI' | 'BANK_TRANSFER';
export type ReimbursementStateFilter = 'open' | 'paid' | 'all';

export interface ReimbursementStaffOption {
  id: string;
  fullName: string;
  role: string;
}

export interface ReimbursementEntry {
  id: string;
  kind: string;
  category: string;
  batchId: string | null;
  batchCode: string | null;
  tripTitle: string | null;
  amountPaise: number;
  entryDate: string;
  note: string | null;
  hasReceipt: boolean;
  approvalStatus: string;
  paidByAdminId: string;
  paidByName: string | null;
  reimbursedAt: string | null;
  reimbursedByAdminId: string | null;
  reimbursedByName: string | null;
  reimbursementMethod: string | null;
  reimbursementReference: string | null;
  createdAt: string;
}

export interface ReimbursementPersonTotal {
  adminUserId: string;
  fullName: string;
  openCount: number;
  openPaise: number;
  pendingCount: number;
  pendingPaise: number;
  paidCount: number;
  paidPaise: number;
}

export interface ReimbursementsListResponse {
  state: ReimbursementStateFilter;
  canManageAll: boolean;
  totalsByPerson: ReimbursementPersonTotal[];
  items: ReimbursementEntry[];
}

export interface ReimbursementPayInput {
  entryIds: string[];
  method: ReimbursementMethod;
  reference?: string | null;
}

export interface ReimbursementPayResponse {
  paidCount: number;
  totalPaise: number;
  paidByAdminId: string;
  method: ReimbursementMethod;
  reimbursedAt: string;
  entryIds: string[];
}

export interface NotificationPreferenceItem {
  kind: string;
  label: string;
  description: string;
  locked: boolean;
  enabled: boolean;
}

export interface NotificationPreferencesResponse {
  items: NotificationPreferenceItem[];
}
