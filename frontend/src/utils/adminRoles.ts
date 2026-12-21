import type { StaffCapability } from '../types/admin';

export type AdminTabKey =
  | 'overview'
  | 'offline'
  | 'cms'
  | 'pages'
  | 'gallery'
  | 'reviews'
  | 'faqs'
  | 'questions'
  | 'catalog'
  | 'locations'
  | 'brochures'
  | 'departures'
  | 'batches'
  | 'bookings'
  | 'customers'
  | 'campaigns'
  | 'promos'
  | 'waitlist'
  | 'leads'
  | 'quotations'
  | 'organizations'
  | 'money'
  | 'invoices'
  | 'analytics'
  | 'vendors'
  | 'receivables'
  | 'reconciliation'
  | 'media'
  | 'automations'
  | 'business'
  | 'audit'
  | 'team'
  | 'tasks'
  | 'availability'
  | 'demand'
  | 'followups'
  | 'credits'
  | 'checks'
  | 'quality'
  | 'rules';

export interface AdminRoleCapabilities {
  canViewTelemetry: boolean;
  canManageSettings: boolean;
  canManageContentVersions: boolean;
  canManagePages: boolean;
  canManageRedirects: boolean;
  canManageMediaLibrary: boolean;
  canManageBrochurePresets: boolean;
  canManageChangeRequests: boolean;
  canManageSocialGallery: boolean;
  canManageReviews: boolean;
  canManageFaqs: boolean;
  canManageQuestions: boolean;
  canViewCategories: boolean;
  canManageCategories: boolean;
  canViewTrips: boolean;
  canManageTrips: boolean;
  /** Location library (super and ops). */
  canViewLocations: boolean;
  canManageLocations: boolean;
  /** Verify places in the location library (super admin only). */
  canVerifyLocations: boolean;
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
  /** Resolve incident reports (ops and super admin only). */
  canResolveIncidents: boolean;
  /** Full customer ID photos and the roster editor (ops and super admin). */
  canViewIdPhotos: boolean;
  /** Returning-customer lookup by phone inside the WhatsApp Desk (ops and super admin). */
  canLookupCustomers: boolean;
  /** Full customer directory, profile editor and merges (ops and super admin). */
  canManageCustomers: boolean;
  /** Manual WhatsApp campaigns & template CRUD (ops and super admin). */
  canManageCampaigns: boolean;
  /** Read message templates & log manual wa.me opens (ops, trek leader, super admin). */
  canUseMessageTemplates: boolean;
  /** Loyalty settings & manual point adjustments (super admin only). */
  canManageLoyalty: boolean;
  canInitiateRefund: boolean;
  canRecordBalancePayments: boolean;
  canManagePromoCodes: boolean;
  canManageWaitlist: boolean;
  canManageLeads: boolean;
  /** Non-binding trip quotations (ops and super admin). */
  canManageQuotations: boolean;
  /** College and company directory: ops and finance read, ops write. */
  canViewOrganizations: boolean;
  canManageOrganizations: boolean;
  /** Mirrors the ops-or-finance guard on /api/admin/finance/*. */
  canViewFinance: boolean;
  /** Batch expense lines and the batch ledger (`can_manage_expenses`). */
  canManageExpenses: boolean;
  /** Monthly overheads (salaries) and ancillary margins; ops log batch expenses only. */
  canManageOverheads: boolean;
  /** Vendors, vendor bills, payments & statements (finance and super admin). */
  canManageVendors: boolean;
  /** Receivables aging report & export (finance, ops and super admin). */
  canViewReceivables: boolean;
  /** Internal payment reconciliation (finance and super admin). */
  canReconcilePayments: boolean;
  /** Analytics & reports (ops, finance, super). */
  canViewAnalytics: boolean;
  /** Automations view/dry-run (ops, super) and manage (super only). */
  canViewAutomations: boolean;
  canManageAutomations: boolean;
  /** Expense approval queue (finance and super admin). */
  canApproveExpenses: boolean;
  /** Edit expense approval threshold in Operations settings (super admin only). */
  canEditExpenseThreshold: boolean;
  canUploadMedia: boolean;
  canViewAuditLogs: boolean;
  /** Team & Roles: staff accounts and role assignment. */
  canManageTeam: boolean;
  /** Task 8 booking productivity, tasks & receipts. */
  canViewTasks: boolean;
  canManageAllTasks: boolean;
  /** Task 22 staff availability (all roles see own; ops/super see everyone). */
  canViewAvailability: boolean;
  canManageTeamAvailability: boolean;
  canTransferBookings: boolean;
  canBulkBookingOps: boolean;
  canMarkNoShow: boolean;
  canDownloadReceipts: boolean;
  /** Invoices and receipts (ops, finance, super). */
  canViewBilling: boolean;
  /** Void, correct, export, GST report (finance, super). */
  canManageBilling: boolean;
  /** Business & tax settings (super admin only). */
  canManageBillingSettings: boolean;
  /** Issued payment receipts of their own departures only. */
  canDownloadLeaderReceipts: boolean;
  /** Demand, sales outlook and departure profit forecasts (ops, finance, super). */
  canViewDemand: boolean;
  /** Waitlist matches, lead order and follow-up lists (ops, super). */
  canViewFollowUps: boolean;
  /** Travel credits and cancellations (ops, finance, super). */
  canViewTravelCredit: boolean;
  /** Finance checks and expected cash flow (finance, super). */
  canReviewFinance: boolean;
  /** Missing information on trek pages (ops, content, super). */
  canViewDataQuality: boolean;
  /** Refund policies, credit settings and alert limits (super admin only). */
  canManageBusinessRules: boolean;
}

export type CapabilityOverrides = Partial<Record<StaffCapability, boolean>>;

function baseRoleCapabilities(role: string): AdminRoleCapabilities {
  const isSuper = role === 'super_admin';
  const isOps = role === 'operations_manager';
  const isContent = role === 'content_manager';
  const isFinance = role === 'finance_manager';
  // Ground staff: desk bookings, check-in, permits and balance collection only.
  const isLeader = role === 'trek_leader';

  return {
    canViewTelemetry: isSuper || isOps,
    canManageSettings: isSuper || isContent,
    canManageContentVersions: isSuper || isContent,
    canManagePages: isSuper || isContent,
    canManageRedirects: isSuper || isContent,
    canManageMediaLibrary: isSuper || isContent || isOps,
    canManageBrochurePresets: isSuper || isContent || isOps,
    canManageChangeRequests: isSuper || isOps,
    canManageSocialGallery: isSuper || isContent,
    canManageReviews: isSuper || isContent,
    canManageFaqs: isSuper || isContent,
    canManageQuestions: isSuper || isContent || isOps,
    canViewCategories: isSuper || isContent || isOps,
    canManageCategories: isSuper || isContent,
    canViewTrips: isSuper || isContent || isOps || isLeader,
    canManageTrips: isSuper || isContent || isOps,
    canViewLocations: isSuper || isOps,
    canManageLocations: isSuper || isOps,
    canVerifyLocations: isSuper,
    canDeleteTrips: isSuper,
    canGenerateBrochures: isSuper || isContent || isOps,
    canViewBatches: isSuper || isOps || isFinance || isLeader,
    canManageBatches: isSuper || isOps,
    canViewBookings: isSuper || isOps || isFinance || isLeader,
    canCreateOfflineBookings: isSuper || isOps || isLeader,
    canUpdateBookingStatus: isSuper || isOps,
    canToggleFieldOps: isSuper || isOps || isLeader,
    canResolveIncidents: isSuper || isOps,
    canViewIdPhotos: isSuper || isOps,
    canLookupCustomers: isSuper || isOps,
    canManageCustomers: isSuper || isOps,
    canManageCampaigns: isSuper || isOps,
    canUseMessageTemplates: isSuper || isOps || isLeader,
    canManageLoyalty: isSuper,
    canInitiateRefund: isSuper || isFinance,
    canRecordBalancePayments: isSuper || isOps || isFinance || isLeader,
    canManagePromoCodes: isSuper || isOps || isFinance,
    canManageWaitlist: isSuper || isOps,
    // Leads hold names and phone numbers: sales follow-up (operations) and super admin.
    canManageLeads: isSuper || isOps,
    canManageQuotations: isSuper || isOps,
    canViewOrganizations: isSuper || isOps || isFinance,
    canManageOrganizations: isSuper || isOps,
    canViewFinance: isSuper || isFinance,
    canManageExpenses: isSuper || isOps || isFinance,
    canManageOverheads: isSuper || isFinance,
    canManageVendors: isSuper || isFinance,
    canViewReceivables: isSuper || isFinance || isOps,
    canReconcilePayments: isSuper || isFinance,
    canViewAnalytics: isSuper || isOps || isFinance,
    canViewAutomations: isSuper || isOps,
    canManageAutomations: isSuper,
    canApproveExpenses: isSuper || isFinance,
    canEditExpenseThreshold: isSuper,
    canUploadMedia: isSuper || isOps || isContent || isFinance,
    canViewAuditLogs: isSuper,
    canManageTeam: isSuper,
    canViewTasks: isSuper || isOps || isFinance || isContent || isLeader,
    canManageAllTasks: isSuper || isOps,
    canViewAvailability: isSuper || isOps || isFinance || isContent || isLeader,
    canManageTeamAvailability: isSuper || isOps,
    canTransferBookings: isSuper || isOps,
    canBulkBookingOps: isSuper || isOps || isLeader,
    canMarkNoShow: isSuper || isOps || isLeader,
    canDownloadReceipts: isSuper || isOps || isFinance,
    canViewBilling: isSuper || isOps || isFinance,
    canManageBilling: isSuper || isFinance,
    canManageBillingSettings: isSuper,
    canDownloadLeaderReceipts: isLeader,
    canViewDemand: isSuper || isOps || isFinance,
    canViewFollowUps: isSuper || isOps,
    canViewTravelCredit: isSuper || isOps || isFinance,
    canReviewFinance: isSuper || isFinance,
    canViewDataQuality: isSuper || isOps || isContent,
    canManageBusinessRules: isSuper,
  };
}

/**
 * Derive UI capabilities matching FastAPI `require_roles(...)` guards, then apply the
 * per-user overrides a super admin set in Team & Roles (the API applies the same rules).
 * Backend authorization remains authoritative for every operation.
 */
export function getRoleCapabilities(
  role: string,
  overrides: CapabilityOverrides = {},
): AdminRoleCapabilities {
  const caps = baseRoleCapabilities(role);
  if (role === 'super_admin') return caps;
  const o = overrides ?? {};
  if (o.can_view_id_photos !== undefined) caps.canViewIdPhotos = o.can_view_id_photos;
  if (o.can_issue_refunds !== undefined) caps.canInitiateRefund = o.can_issue_refunds;
  if (o.can_edit_cms !== undefined) {
    caps.canManageSettings = o.can_edit_cms;
    caps.canManageSocialGallery = o.can_edit_cms;
  }
  if (o.can_manage_batches !== undefined) {
    caps.canManageBatches = o.can_manage_batches;
    if (o.can_manage_batches) caps.canViewBatches = true;
  }
  if (o.can_manage_expenses !== undefined) {
    caps.canManageExpenses = o.can_manage_expenses;
    // A grant opens the full ledger (overheads and margins); a revoke closes all editing.
    caps.canManageOverheads = o.can_manage_expenses;
    if (o.can_manage_expenses) caps.canViewFinance = true;
  }
  return caps;
}

/** Allowed tabs in Command Center order (Desk, Bookings, Trips, Money, Website & System). */
export function getAllowedTabs(role: string, overrides: CapabilityOverrides = {}): AdminTabKey[] {
  const caps = getRoleCapabilities(role, overrides);
  const tabs: AdminTabKey[] = [];
  if (caps.canCreateOfflineBookings) tabs.push('offline');
  if (caps.canViewTelemetry) tabs.push('overview');
  if (caps.canViewBookings) tabs.push('bookings');
  if (caps.canManageCustomers) tabs.push('customers');
  if (caps.canManageCampaigns) tabs.push('campaigns');
  if (caps.canManageWaitlist) tabs.push('waitlist');
  if (caps.canManageLeads) tabs.push('leads');
  if (caps.canManageQuotations) tabs.push('quotations');
  if (caps.canViewOrganizations) tabs.push('organizations');
  if (caps.canViewFollowUps) tabs.push('followups');
  if (caps.canViewTravelCredit) tabs.push('credits');
  if (caps.canManagePromoCodes) tabs.push('promos');
  if (caps.canViewBookings) tabs.push('departures');
  if (caps.canViewBatches) tabs.push('batches');
  if (caps.canViewDemand) tabs.push('demand');
  if (caps.canViewTasks) tabs.push('tasks');
  if (caps.canViewAvailability) tabs.push('availability');
  if (caps.canViewCategories) tabs.push('catalog');
  if (caps.canViewLocations) tabs.push('locations');
  if (caps.canGenerateBrochures && caps.canViewTrips) tabs.push('brochures');
  if (caps.canViewFinance) tabs.push('money');
  if (caps.canViewAnalytics) tabs.push('analytics');
  if (caps.canViewBilling) tabs.push('invoices');
  if (caps.canManageVendors) tabs.push('vendors');
  if (caps.canViewReceivables) tabs.push('receivables');
  if (caps.canReconcilePayments) tabs.push('reconciliation');
  if (caps.canReviewFinance) tabs.push('checks');
  if (caps.canManageSettings) tabs.push('cms');
  if (caps.canManagePages) tabs.push('pages');
  if (caps.canViewDataQuality) tabs.push('quality');
  if (caps.canManageReviews) tabs.push('reviews');
  if (caps.canManageQuestions) tabs.push('questions');
  if (caps.canManageFaqs) tabs.push('faqs');
  if (caps.canManageSocialGallery) tabs.push('gallery');
  if (caps.canUploadMedia) tabs.push('media');
  if (caps.canViewAutomations) tabs.push('automations');
  if (caps.canManageBillingSettings) tabs.push('business');
  if (caps.canManageBusinessRules) tabs.push('rules');
  if (caps.canViewAuditLogs) tabs.push('audit');
  if (caps.canManageTeam) tabs.push('team');
  return tabs;
}

/** Each role's natural home tab on sign-in. */
const DEFAULT_TAB_BY_ROLE: Record<string, AdminTabKey> = {
  super_admin: 'overview',
  operations_manager: 'offline',
  trek_leader: 'departures',
  finance_manager: 'money',
  content_manager: 'cms',
};

export function getDefaultTab(
  role: string,
  overrides: CapabilityOverrides = {},
): AdminTabKey | null {
  const allowed = getAllowedTabs(role, overrides);
  const preferred = DEFAULT_TAB_BY_ROLE[role];
  if (preferred && allowed.includes(preferred)) return preferred;
  return allowed[0] ?? null;
}
