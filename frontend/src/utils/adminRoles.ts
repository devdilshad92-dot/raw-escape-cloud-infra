export type AdminTabKey =
  | 'overview'
  | 'offline'
  | 'cms'
  | 'gallery'
  | 'reviews'
  | 'faqs'
  | 'questions'
  | 'catalog'
  | 'brochures'
  | 'batches'
  | 'bookings'
  | 'promos'
  | 'waitlist'
  | 'leads'
  | 'money'
  | 'media'
  | 'audit'
  | 'team';

export interface AdminRoleCapabilities {
  canViewTelemetry: boolean;
  canManageSettings: boolean;
  canManageSocialGallery: boolean;
  canManageReviews: boolean;
  canManageFaqs: boolean;
  canManageQuestions: boolean;
  canViewCategories: boolean;
  canManageCategories: boolean;
  canViewTrips: boolean;
  canManageTrips: boolean;
  /** Mirrors the super-admin-only guard on DELETE /api/admin/trips/{id}. */
  canDeleteTrips: boolean;
  canGenerateBrochures: boolean;
  canViewBatches: boolean;
  canManageBatches: boolean;
  canViewBookings: boolean;
  /** Mirrors the ops-only guard on POST /api/admin/bookings/offline. */
  canCreateOfflineBookings: boolean;
  canUpdateBookingStatus: boolean;
  /** Check-in and forest permit toggles (ops and trek leaders). */
  canToggleFieldOps: boolean;
  /** Full customer ID photos and the roster editor (ops and super admin). */
  canViewIdPhotos: boolean;
  canInitiateRefund: boolean;
  canRecordBalancePayments: boolean;
  canManagePromoCodes: boolean;
  canManageWaitlist: boolean;
  canManageLeads: boolean;
  /** Mirrors the ops-or-finance guard on /api/admin/finance/*. */
  canViewFinance: boolean;
  /** Monthly overheads (salaries) and ancillary margins; ops log batch expenses only. */
  canManageOverheads: boolean;
  canUploadMedia: boolean;
  canViewAuditLogs: boolean;
  /** Team & Roles: staff accounts and role assignment. */
  canManageTeam: boolean;
}

/**
 * Derive UI capabilities matching FastAPI `require_roles(...)` guards.
 * Backend authorization remains authoritative for every operation.
 */
export function getRoleCapabilities(role: string): AdminRoleCapabilities {
  const isSuper = role === 'super_admin';
  const isOps = role === 'operations_manager';
  const isContent = role === 'content_manager';
  const isFinance = role === 'finance_manager';
  // Ground staff: desk bookings, check-in, permits and balance collection only.
  const isLeader = role === 'trek_leader';

  return {
    canViewTelemetry: isSuper || isOps,
    canManageSettings: isSuper || isContent,
    canManageSocialGallery: isSuper || isContent,
    canManageReviews: isSuper || isContent,
    canManageFaqs: isSuper || isContent,
    canManageQuestions: isSuper || isContent || isOps,
    canViewCategories: isSuper || isContent || isOps,
    canManageCategories: isSuper || isContent,
    canViewTrips: isSuper || isContent || isOps || isLeader,
    canManageTrips: isSuper || isContent || isOps,
    canDeleteTrips: isSuper,
    canGenerateBrochures: isSuper || isContent || isOps,
    canViewBatches: isSuper || isOps || isFinance || isLeader,
    canManageBatches: isSuper || isOps,
    canViewBookings: isSuper || isOps || isFinance || isLeader,
    canCreateOfflineBookings: isSuper || isOps || isLeader,
    canUpdateBookingStatus: isSuper || isOps,
    canToggleFieldOps: isSuper || isOps || isLeader,
    canViewIdPhotos: isSuper || isOps,
    canInitiateRefund: isSuper || isFinance,
    canRecordBalancePayments: isSuper || isOps || isFinance || isLeader,
    canManagePromoCodes: isSuper || isOps || isFinance,
    canManageWaitlist: isSuper || isOps,
    // Leads hold names and phone numbers: sales follow-up (operations) and super admin.
    canManageLeads: isSuper || isOps,
    canViewFinance: isSuper || isOps || isFinance,
    canManageOverheads: isSuper || isFinance,
    canUploadMedia: isSuper || isOps || isContent || isFinance,
    canViewAuditLogs: isSuper,
    canManageTeam: isSuper,
  };
}

/** Allowed tabs in Command Center order (Desk, Bookings, Trips, Money, Website & System). */
export function getAllowedTabs(role: string): AdminTabKey[] {
  const caps = getRoleCapabilities(role);
  const tabs: AdminTabKey[] = [];
  if (caps.canCreateOfflineBookings) tabs.push('offline');
  if (caps.canViewTelemetry) tabs.push('overview');
  if (caps.canViewBookings) tabs.push('bookings');
  if (caps.canManageWaitlist) tabs.push('waitlist');
  if (caps.canManageLeads) tabs.push('leads');
  if (caps.canManagePromoCodes) tabs.push('promos');
  if (caps.canViewBatches) tabs.push('batches');
  if (caps.canViewCategories) tabs.push('catalog');
  if (caps.canGenerateBrochures && caps.canViewTrips) tabs.push('brochures');
  if (caps.canViewFinance) tabs.push('money');
  if (caps.canManageSettings) tabs.push('cms');
  if (caps.canManageReviews) tabs.push('reviews');
  if (caps.canManageQuestions) tabs.push('questions');
  if (caps.canManageFaqs) tabs.push('faqs');
  if (caps.canManageSocialGallery) tabs.push('gallery');
  if (caps.canUploadMedia) tabs.push('media');
  if (caps.canViewAuditLogs) tabs.push('audit');
  if (caps.canManageTeam) tabs.push('team');
  return tabs;
}

/** Each role's natural home tab on sign-in. */
const DEFAULT_TAB_BY_ROLE: Record<string, AdminTabKey> = {
  super_admin: 'overview',
  operations_manager: 'offline',
  trek_leader: 'offline',
  finance_manager: 'money',
  content_manager: 'cms',
};

export function getDefaultTab(role: string): AdminTabKey | null {
  const allowed = getAllowedTabs(role);
  const preferred = DEFAULT_TAB_BY_ROLE[role];
  if (preferred && allowed.includes(preferred)) return preferred;
  return allowed[0] ?? null;
}
