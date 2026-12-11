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
  | 'audit';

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
  canGenerateBrochures: boolean;
  canViewBatches: boolean;
  canManageBatches: boolean;
  canViewBookings: boolean;
  /** Mirrors the ops-only guard on POST /api/admin/bookings/offline. */
  canCreateOfflineBookings: boolean;
  canUpdateBookingStatus: boolean;
  canInitiateRefund: boolean;
  canRecordBalancePayments: boolean;
  canManagePromoCodes: boolean;
  canManageWaitlist: boolean;
  canManageLeads: boolean;
  /** Mirrors the ops-or-finance guard on /api/admin/finance/*. */
  canViewFinance: boolean;
  canUploadMedia: boolean;
  canViewAuditLogs: boolean;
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

  return {
    canViewTelemetry: isSuper || isOps,
    canManageSettings: isSuper || isContent,
    canManageSocialGallery: isSuper || isContent,
    canManageReviews: isSuper || isContent,
    canManageFaqs: isSuper || isContent,
    canManageQuestions: isSuper || isContent || isOps,
    canViewCategories: isSuper || isContent || isOps,
    canManageCategories: isSuper || isContent,
    canViewTrips: isSuper || isContent || isOps,
    canManageTrips: isSuper || isContent || isOps,
    canGenerateBrochures: isSuper || isContent || isOps,
    canViewBatches: isSuper || isOps || isFinance,
    canManageBatches: isSuper || isOps,
    canViewBookings: isSuper || isOps || isFinance,
    canCreateOfflineBookings: isSuper || isOps,
    canUpdateBookingStatus: isSuper || isOps,
    canInitiateRefund: isSuper || isFinance,
    canRecordBalancePayments: isSuper || isOps || isFinance,
    canManagePromoCodes: isSuper || isOps || isFinance,
    canManageWaitlist: isSuper || isOps,
    // Leads hold names and phone numbers: sales follow-up (operations) and super admin.
    canManageLeads: isSuper || isOps,
    canViewFinance: isSuper || isOps || isFinance,
    canUploadMedia: isSuper || isOps || isContent || isFinance,
    canViewAuditLogs: isSuper,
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
  if (caps.canViewTrips || caps.canViewCategories) tabs.push('catalog');
  if (caps.canGenerateBrochures && caps.canViewTrips) tabs.push('brochures');
  if (caps.canViewFinance) tabs.push('money');
  if (caps.canManageSettings) tabs.push('cms');
  if (caps.canManageReviews) tabs.push('reviews');
  if (caps.canManageQuestions) tabs.push('questions');
  if (caps.canManageFaqs) tabs.push('faqs');
  if (caps.canManageSocialGallery) tabs.push('gallery');
  if (caps.canUploadMedia) tabs.push('media');
  if (caps.canViewAuditLogs) tabs.push('audit');
  return tabs;
}
