import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AdminBatchesSection } from '../components/admin/AdminBatchesSection';
import { AdminBookingsSection } from '../components/admin/AdminBookingsSection';
import { AdminCommandPalette } from '../components/admin/AdminCommandPalette';
import { AdminCreateMenu } from '../components/admin/AdminCreateMenu';
import { NotificationBell } from '../components/admin/NotificationBell';
import { AdminTasksSection } from '../components/admin/AdminTasksSection';
import { AdminDeparturesSection } from '../components/admin/departures/AdminDeparturesSection';
import { TodaySnapshotCards } from '../components/admin/TodaySnapshotCards';
import { AttentionList } from '../components/admin/AttentionList';
import { AdminOnlineBookingSwitch } from '../components/admin/AdminOnlineBookingSwitch';
import { AdminOfflineBookingDesk } from '../components/admin/AdminOfflineBookingDesk';
import { BulkBookingImport } from '../components/admin/bookings/BulkBookingImport';
import { AdminOverviewSection } from '../components/admin/AdminOverviewSection';
import {
  AdminBottomNav,
  AdminNavDrawer,
  AdminSidebar,
  AdminWorkspacePills,
} from '../components/admin/AdminSidebar';
import { AdminFinancePnlPanel } from '../components/admin/AdminFinancePnlPanel';
import { AdminAvailabilitySection } from '../components/admin/AdminAvailabilitySection';
import { ExpenseApprovalsPanel } from '../components/admin/finance/ExpenseApprovalsPanel';
import { ReimbursementsPanel } from '../components/admin/finance/ReimbursementsPanel';
import { ReceivablesSection } from '../components/admin/finance/ReceivablesSection';
import { ReconciliationSection } from '../components/admin/finance/ReconciliationSection';
import { VendorsSection } from '../components/admin/finance/VendorsSection';
import { AdminTeamSection } from '../components/admin/AdminTeamSection';
import { leaveEditor } from '../utils/leaveGuard';
import { ADMIN_TAB_LABELS } from '../utils/adminTabLabels';
import {
  COMMUNITY_TABS,
  getAllowedWorkspaces,
  workspaceForTab,
  type AdminWorkspaceKey,
} from '../utils/adminWorkspaces';
import { MenuIcon } from '../components/common/Icons';
import { Pin } from 'lucide-react';
import { useAdminTheme } from '../hooks/useAdminTheme';
import { useAdminPreferences } from '../hooks/useAdminPreferences';
import { AdminSessionsDrawer } from '../components/admin/AdminSessionsDrawer';
import { AdminSectionErrorBoundary } from '../components/admin/AdminSectionErrorBoundary';
import { MAX_PINNED_TABS } from '../utils/adminPreferences';
import {
  leadToPrefill,
  MAX_STAFF_SEATS,
  waitlistToPrefill,
  type DeskPrefill,
} from '../utils/deskPrefill';
import { AdminPromoCodesSection } from '../components/admin/AdminPromoCodesSection';
import { AdminFaqsSection } from '../components/admin/AdminFaqsSection';
import { AdminReviewsSection } from '../components/admin/AdminReviewsSection';
import { AdminQuestionsSection } from '../components/admin/AdminQuestionsSection';
import { AdminLeadsSection } from '../components/admin/AdminLeadsSection';
import { AdminOrganizationsSection } from '../components/admin/organizations/AdminOrganizationsSection';
import { AdminCustomersSection } from '../components/admin/customers/AdminCustomersSection';
import { AdminQuotationsSection } from '../components/admin/quotations/AdminQuotationsSection';
import { AdminWaitlistSection } from '../components/admin/AdminWaitlistSection';
import { AdminSocialGallerySection } from '../components/admin/AdminSocialGallerySection';
import { AdminSiteSettingsSection } from '../components/admin/AdminSiteSettingsSection';
import { AdminTelemetryDrawer } from '../components/admin/AdminTelemetryDrawer';
import {
  DEFAULT_PAGE_SIZE,
  paginateItems,
  TablePagination,
} from '../components/admin/TablePagination';
import { S3UploadField } from '../components/admin/S3UploadField';
import {
  ADMIN_TABLE_TD,
  ADMIN_TABLE_TH,
  ADMIN_TABLE_THEAD_ROW,
  ADMIN_TABLE_TR,
  ADMIN_TABLE_WRAP,
} from '../components/admin/AdminFormPrimitives';
import { useAdminAuth } from '../context/adminAuthStore';
import { checkInSync } from '../services/checkInSync';
import { ApiError } from '../services/apiError';
import {
  fetchAdminBatches,
  fetchAdminBookings,
  fetchAdminCategories,
  fetchAdminSettings,
  fetchAdminTelemetry,
  fetchAdminTrips,
  fetchAuditLogs,
  deleteAdminWaitlistEntry,
} from '../services/adminCmsApi';
import type {
  AdminBatch,
  AdminBookingSummary,
  AdminCategory,
  AdminLead,
  AdminSettingsRecord,
  AdminTelemetry,
  AdminTrip,
  AuditLogEntry,
  PresignedUploadResponse,
  UploadCategory,
} from '../types/admin';
import {
  getAllowedTabs,
  getDefaultTab,
  getRoleCapabilities,
  type AdminTabKey,
} from '../utils/adminRoles';
import { Seo } from '../components/seo/Seo';
import { fetchPublicSettings } from '../services/landingApi';
import { themeTemplateKey, type BrochureTemplateKey } from '../types/brochure';

// The trip editor and brochure studio load on first open, so the WhatsApp Desk starts fast
// on phones. Site CMS stays eager: content managers land on it.
const AdminCatalogSection = lazy(() =>
  import('../components/admin/AdminCatalogSection').then((m) => ({ default: m.AdminCatalogSection })),
);
const AdminLocationsSection = lazy(() =>
  import('../components/admin/locations/AdminLocationsSection').then((m) => ({
    default: m.AdminLocationsSection,
  })),
);
const AdminBrochureStudioSection = lazy(() =>
  import('../components/admin/AdminBrochureStudioSection').then((m) => ({
    default: m.AdminBrochureStudioSection,
  })),
);
const AdminCampaignsSection = lazy(() =>
  import('../components/admin/campaigns/AdminCampaignsSection').then((m) => ({
    default: m.AdminCampaignsSection,
  })),
);
const DemandSection = lazy(() =>
  import('../components/admin/insights/DemandSection').then((m) => ({
    default: m.DemandSection,
  })),
);
const FollowUpsSection = lazy(() =>
  import('../components/admin/insights/FollowUpsSection').then((m) => ({
    default: m.FollowUpsSection,
  })),
);
const FinanceChecksSection = lazy(() =>
  import('../components/admin/insights/FinanceChecksSection').then((m) => ({
    default: m.FinanceChecksSection,
  })),
);
const ContentQualitySection = lazy(() =>
  import('../components/admin/insights/ContentQualitySection').then((m) => ({
    default: m.ContentQualitySection,
  })),
);
const TravelCreditsSection = lazy(() =>
  import('../components/admin/insights/TravelCreditsSection').then((m) => ({
    default: m.TravelCreditsSection,
  })),
);
const BusinessRulesSection = lazy(() =>
  import('../components/admin/insights/BusinessRulesSection').then((m) => ({
    default: m.BusinessRulesSection,
  })),
);
const AdminPagesSection = lazy(() =>
  import('../components/admin/AdminPagesSection').then((m) => ({ default: m.AdminPagesSection })),
);
const AdminMediaLibrarySection = lazy(() =>
  import('../components/admin/AdminMediaLibrarySection').then((m) => ({
    default: m.AdminMediaLibrarySection,
  })),
);
const AdminChangeRequestsPanel = lazy(() =>
  import('../components/admin/AdminChangeRequestsPanel').then((m) => ({
    default: m.AdminChangeRequestsPanel,
  })),
);
const AnalyticsSection = lazy(() =>
  import('../components/admin/analytics/AnalyticsSection').then((m) => ({
    default: m.AnalyticsSection,
  })),
);
const AutomationsSection = lazy(() =>
  import('../components/admin/automations/AutomationsSection').then((m) => ({
    default: m.AutomationsSection,
  })),
);
const InvoicesSection = lazy(() =>
  import('../components/admin/billing/InvoicesSection').then((m) => ({
    default: m.InvoicesSection,
  })),
);
const BusinessTaxSettings = lazy(() =>
  import('../components/admin/billing/BusinessTaxSettings').then((m) => ({
    default: m.BusinessTaxSettings,
  })),
);

const SECTION_FALLBACK = (
  <div
    aria-busy="true"
    aria-label="Loading section"
    className="h-64 rounded-2xl border border-admin-gray-200 bg-white animate-pulse"
  />
);

const UPLOAD_CATEGORIES: Array<{ value: UploadCategory; label: string }> = [
  { value: 'hero_banner', label: 'Public: Hero Banner' },
  { value: 'site_logo', label: 'Public: Site Logo' },
  { value: 'trip_cover', label: 'Public: Trip Cover' },
  { value: 'trip_gallery', label: 'Public: Trip Gallery' },
  { value: 'social_moment', label: 'Public: Social Moment' },
  { value: 'expense_receipt', label: 'Private: Expense Receipt' },
  { value: 'invoice', label: 'Private: Invoice' },
  { value: 'customer_document', label: 'Private: Customer Document' },
];

/**
 * Role-protected Admin Dashboard & Dynamic CMS (`/admin/dashboard`).
 */
export function AdminDashboardPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { admin, signOut, getValidAccessToken } = useAdminAuth();

  const overrides = admin?.permissionOverrides;
  const capabilities = useMemo(
    () => getRoleCapabilities(admin?.role ?? '', overrides),
    [admin?.role, overrides],
  );
  // DevOps telemetry is granted per account (the hidden platform admin), never by role.
  const canViewDevops = admin?.canViewDevops ?? false;
  const allowedTabs = useMemo(
    () => getAllowedTabs(admin?.role ?? '', overrides),
    [admin?.role, overrides],
  );
  const defaultTab = useMemo(
    () => getDefaultTab(admin?.role ?? '', overrides) ?? allowedTabs[0] ?? 'media',
    [admin?.role, overrides, allowedTabs],
  );

  // Active tab & departure batch come from URL query params (?tab= & ?batch=).
  const rawTabParam = searchParams.get('tab');
  const isTabParamValid =
    rawTabParam !== null && allowedTabs.includes(rawTabParam as AdminTabKey);
  const activeTab: AdminTabKey = isTabParamValid
    ? (rawTabParam as AdminTabKey)
    : defaultTab;
  const activeBatchId = activeTab === 'departures' ? searchParams.get('batch') : null;
  const activeBookingId = activeTab === 'bookings' ? searchParams.get('booking') : null;
  const activeCustomerId = activeTab === 'customers' ? searchParams.get('customer') : null;

  const [bookingsInitialSearch, setBookingsInitialSearch] = useState<{
    query: string;
    nonce: number;
  } | null>(null);

  const openTab = useCallback(
    (
      tab: AdminTabKey,
      opts?: {
        batch?: string | null;
        bookingId?: string | null;
        bookingRef?: string | null;
        customerId?: string | null;
        replace?: boolean;
      },
    ) => {
      const next = new URLSearchParams();
      next.set('tab', tab);
      if (tab === 'departures' && opts?.batch) {
        next.set('batch', opts.batch);
      }
      if (tab === 'bookings' && opts?.bookingId) {
        next.set('booking', opts.bookingId);
      }
      if (tab === 'customers' && opts?.customerId) {
        next.set('customer', opts.customerId);
      }
      if (tab === 'bookings' && opts?.bookingRef) {
        setBookingsInitialSearch((prev) => ({
          query: opts.bookingRef as string,
          nonce: (prev?.nonce ?? 0) + 1,
        }));
      }
      const go = () => setSearchParams(next, { replace: Boolean(opts?.replace) });
      // Automatic corrections go straight through; a person is asked about unsaved work first.
      if (opts?.replace) go();
      else leaveEditor(go);
    },
    [setSearchParams],
  );

  // Replace missing or disallowed ?tab= silently; strip stale ?batch= / ?booking= / ?customer= off other tabs.
  useEffect(() => {
    if (!admin || allowedTabs.length === 0) return;
    if (!isTabParamValid) {
      openTab(defaultTab, { replace: true });
      return;
    }
    if (activeTab !== 'departures' && searchParams.has('batch')) {
      openTab(activeTab, { replace: true });
      return;
    }
    if (activeTab !== 'bookings' && searchParams.has('booking')) {
      openTab(activeTab, { replace: true });
      return;
    }
    if (activeTab !== 'customers' && searchParams.has('customer')) {
      openTab(activeTab, { replace: true });
    }
  }, [admin, allowedTabs, isTabParamValid, defaultTab, activeTab, searchParams, openTab]);

  const [settings, setSettings] = useState<AdminSettingsRecord | null>(null);
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [trips, setTrips] = useState<AdminTrip[]>([]);
  const [batches, setBatches] = useState<AdminBatch[]>([]);
  const [bookings, setBookings] = useState<AdminBookingSummary[]>([]);
  const [telemetry, setTelemetry] = useState<AdminTelemetry | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditPage, setAuditPage] = useState(1);
  const [auditPageSize, setAuditPageSize] = useState(DEFAULT_PAGE_SIZE);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [telemetryError, setTelemetryError] = useState<string | null>(null);
  const [isTelemetryLoading, setIsTelemetryLoading] = useState<boolean>(false);
  const [isTelemetryDrawerOpen, setIsTelemetryDrawerOpen] = useState<boolean>(false);
  const [isSessionsOpen, setIsSessionsOpen] = useState<boolean>(false);
  const [isNavOpen, setIsNavOpen] = useState<boolean>(false);
  const {
    preference: themePreference,
    setPreference: setThemePreference,
  } = useAdminTheme();
  const {
    prefs,
    togglePin,
    markVisited,
    changeDensity,
    toggleColumn,
  } = useAdminPreferences(admin?.id, allowedTabs);

  useEffect(() => {
    if (admin && isTabParamValid) {
      markVisited(activeTab);
    }
  }, [admin, isTabParamValid, activeTab, markVisited]);
  // Roles without settings access still see the CMS "Top Pick" via the public settings.
  const [publicFeatured, setPublicFeatured] = useState<{ template?: string; label?: string } | null>(
    null,
  );

  const [deskPrefill, setDeskPrefill] = useState<DeskPrefill | null>(null);
  const [deskNotice, setDeskNotice] = useState<string | null>(null);
  const [pnlVersion, setPnlVersion] = useState(0);
  const [quotePrefillLead, setQuotePrefillLead] = useState<AdminLead | null>(null);
  const canConvertToDesk = capabilities.canCreateOfflineBookings && allowedTabs.includes('offline');

  const openDeskWith = (prefill: DeskPrefill) => {
    setDeskPrefill(prefill);
    setDeskNotice(null);
    openTab('offline');
  };

  // Close out the converted waitlist entry once its booking exists (leads are converted server-side).
  const handlePrefillBooked = async (prefill: DeskPrefill) => {
    if (!prefill.waitlistId) return;
    try {
      const token = await getValidAccessToken();
      if (!token) return;
      await deleteAdminWaitlistEntry(token, prefill.waitlistId);
    } catch (err) {
      setDeskNotice(
        `Booking saved, but the waitlist entry was not updated: ${
          err instanceof Error ? err.message : 'unknown error'
        }`,
      );
    }
  };

  const [mediaCategory, setMediaCategory] = useState<UploadCategory>('trip_cover');
  const [uploadedAssets, setUploadedAssets] = useState<PresignedUploadResponse[]>([]);
  const [mediaRefreshKey, setMediaRefreshKey] = useState(0);

  const workspaces = useMemo(
    () => getAllowedWorkspaces(allowedTabs, admin?.role),
    [allowedTabs, admin?.role],
  );
  const activeWorkspace =
    workspaces.find((ws) => ws.key === workspaceForTab(activeTab, admin?.role).key) ?? workspaces[0];
  const handleSelectWorkspace = (key: AdminWorkspaceKey) => {
    const ws = workspaces.find((w) => w.key === key);
    if (ws) openTab(ws.pills[0].tabs[0]);
  };
  const communityTabs = COMMUNITY_TABS.filter((t) => allowedTabs.includes(t));

  // A quiet reload refreshes shared data without replacing the open screen with a skeleton.
  const loadWorkspaceData = useCallback(async (opts?: { quiet?: boolean }) => {
    if (!opts?.quiet) setIsLoading(true);
    setLoadError(null);
    try {
      const token = await getValidAccessToken();
      if (!token) {
        return;
      }

      const tasks: Array<Promise<void>> = [];

      if (capabilities.canManageSettings) {
        tasks.push(
          fetchAdminSettings(token)
            .then((res) => setSettings(res))
            .catch((err: unknown) => {
              // A fresh database has no settings row yet; the settings form creates it.
              if (err instanceof ApiError && err.status === 404) {
                setSettings(null);
                return;
              }
              throw err;
            }),
        );
      }
      if (capabilities.canViewCategories) {
        tasks.push(fetchAdminCategories(token).then((res) => setCategories(res)));
      }
      if (capabilities.canViewTrips) {
        tasks.push(fetchAdminTrips(token).then((res) => setTrips(res)));
      }
      if (capabilities.canViewBatches) {
        tasks.push(fetchAdminBatches(token).then((res) => setBatches(res)));
      }
      if (capabilities.canViewBookings) {
        tasks.push(fetchAdminBookings(token).then((res) => setBookings(res)));
      }
      if (canViewDevops) {
        tasks.push(
          fetchAdminTelemetry(token)
            .then((res) => {
              setTelemetry(res);
              setTelemetryError(null);
            })
            .catch((err) => {
              setTelemetryError(
                err instanceof Error ? err.message : 'Unable to fetch telemetry.',
              );
            }),
        );
      }
      if (!capabilities.canManageSettings && capabilities.canGenerateBrochures) {
        tasks.push(
          fetchPublicSettings()
            .then((res) =>
              setPublicFeatured({
                template: res.featuredBrochureTemplate,
                label: res.featuredBrochureBadgeLabel,
              }),
            )
            // Optional: pickers simply show no badge if this fails.
            .catch(() => setPublicFeatured(null)),
        );
      }
      if (capabilities.canViewAuditLogs) {
        tasks.push(fetchAuditLogs(token, 50).then((res) => setAuditLogs(res)));
      }

      await Promise.all(tasks);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load admin workspace.');
    } finally {
      setIsLoading(false);
    }
  }, [capabilities, canViewDevops, getValidAccessToken]);

  useEffect(() => {
    if (admin) {
      void loadWorkspaceData();
    }
  }, [admin, loadWorkspaceData]);

  const handleRefreshTelemetry = async () => {
    if (!canViewDevops) return;
    setIsTelemetryLoading(true);
    setTelemetryError(null);
    try {
      const token = await getValidAccessToken();
      if (!token) return;
      const snapshot = await fetchAdminTelemetry(token);
      setTelemetry(snapshot);
    } catch (err) {
      setTelemetryError(err instanceof Error ? err.message : 'Unable to load telemetry.');
    } finally {
      setIsTelemetryLoading(false);
    }
  };

  const handleSignOut = async () => {
    const waiting = checkInSync.getState().pending.length;
    if (
      waiting > 0 &&
      !window.confirm(
        `${waiting} ${waiting === 1 ? 'check-in has' : 'check-ins have'} not reached the server yet and will be lost. Sign out anyway?`,
      )
    ) {
      return;
    }
    await signOut();
    navigate('/admin/login', { replace: true });
  };

  const featuredRaw = settings?.featuredBrochureTemplate ?? publicFeatured?.template;
  const featuredTemplate: BrochureTemplateKey | null = featuredRaw ? themeTemplateKey(featuredRaw) : null;
  const featuredBadgeLabel = settings?.featuredBrochureBadgeLabel ?? publicFeatured?.label ?? null;

  if (!admin) {
    return null;
  }

  return (
    // overflow-x-clip (not hidden) keeps this from becoming a scroll container, so the sticky
    // top bar, navigation rail and live preview panes stick to the viewport.
    <div
      data-density={prefs.tableDensity}
      className="admin-studio [--admin-thumbbar-h:calc(3.5rem+env(safe-area-inset-bottom))] lg:[--admin-thumbbar-h:0px] min-h-screen flex flex-col lg:flex-row bg-admin-gray-50 text-admin-gray-900 overflow-x-clip"
    >
      <a
        href="#admin-main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:rounded-lg focus:bg-admin-green-700 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Skip to main content
      </a>
      <Seo title="Admin Dashboard" siteTitle={settings?.siteTitle} noindex />
      <AdminSidebar
        admin={admin}
        siteTitle={settings?.siteTitle}
        workspaces={workspaces}
        activeWorkspace={activeWorkspace?.key ?? 'desk'}
        onSelectWorkspace={handleSelectWorkspace}
        onSignOut={handleSignOut}
        pinnedTabs={prefs.pinnedTabs}
        activeTab={activeTab}
        onSelectTab={(tab) => openTab(tab)}
        onOpenSessions={() => setIsSessionsOpen(true)}
        themePreference={themePreference}
        onChangeTheme={setThemePreference}
        tableDensity={prefs.tableDensity}
        onChangeDensity={changeDensity}
      />
      <AdminNavDrawer
        isOpen={isNavOpen}
        pinnedLimitReached={prefs.pinnedTabs.length >= MAX_PINNED_TABS}
        onTogglePin={togglePin}
        onClose={() => setIsNavOpen(false)}
        admin={admin}
        siteTitle={settings?.siteTitle}
        workspaces={workspaces}
        activeWorkspace={activeWorkspace?.key ?? 'desk'}
        onSelectWorkspace={handleSelectWorkspace}
        onSignOut={handleSignOut}
        pinnedTabs={prefs.pinnedTabs}
        activeTab={activeTab}
        onSelectTab={(tab) => openTab(tab)}
        onOpenSessions={() => setIsSessionsOpen(true)}
        themePreference={themePreference}
        onChangeTheme={setThemePreference}
        tableDensity={prefs.tableDensity}
        onChangeDensity={changeDensity}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 bg-admin-gray-50/95 backdrop-blur-md border-b border-admin-gray-200 px-3.5 sm:px-page-margin lg:px-gutter-lg pt-2.5 pb-2 lg:py-3 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-gutter-sm min-w-0">
              <button
                type="button"
                aria-label="Open admin navigation"
                aria-expanded={isNavOpen}
                onClick={() => setIsNavOpen(true)}
                className="lg:hidden inline-flex items-center justify-center w-10 h-10 shrink-0 rounded-full border border-admin-gray-200 bg-white hover:bg-admin-gray-100"
              >
                <MenuIcon className="w-5 h-5" />
              </button>
              <div className="min-w-0 flex flex-col lg:flex-row lg:items-center lg:gap-gutter-md">
                <p className="lg:order-2 w-fit font-mono text-[11px] font-semibold leading-4 uppercase tracking-[0.04em] text-admin-gold-800 lg:px-2.5 lg:py-1 lg:rounded-full lg:bg-admin-gold-50 truncate">
                  {activeWorkspace?.badge}
                </p>
                <h1 className="font-admin-display text-[17px] lg:text-lg font-semibold tracking-tight text-admin-gray-900 truncate">
                  {activeWorkspace?.title}
                </h1>
                <p className="sr-only">
                  Signed in as {admin.fullName} ({admin.role})
                </p>
              </div>
            </div>

            <div className="flex items-center gap-gutter-xs sm:gap-gutter-sm shrink-0">
              {(() => {
                const isPinned = prefs.pinnedTabs.includes(activeTab);
                const canPin = isPinned || prefs.pinnedTabs.length < MAX_PINNED_TABS;
                const tabLabel = ADMIN_TAB_LABELS[activeTab];
                return (
                  <button
                    type="button"
                    aria-pressed={isPinned}
                    aria-label={isPinned ? `Unpin ${tabLabel}` : `Pin ${tabLabel}`}
                    title={
                      canPin
                        ? isPinned
                          ? `Unpin ${tabLabel}`
                          : `Pin ${tabLabel}`
                        : `You can pin up to ${MAX_PINNED_TABS} tabs`
                    }
                    disabled={!canPin}
                    onClick={() => togglePin(activeTab)}
                    className={`hidden sm:inline-flex items-center justify-center w-10 min-h-[40px] rounded-full border transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600 disabled:opacity-50 ${
                      isPinned
                        ? 'border-admin-green-700 bg-admin-green-50 text-admin-green-800'
                        : 'border-admin-gray-200 bg-white text-admin-gray-600 hover:bg-admin-gray-100'
                    }`}
                  >
                    <Pin className="h-4 w-4" aria-hidden="true" />
                  </button>
                );
              })()}
              <AdminCommandPalette
                getToken={getValidAccessToken}
                allowedTabs={allowedTabs}
                recentTabs={prefs.recentTabs.filter((tab) => tab !== activeTab)}
                capabilities={capabilities}
                onOpenTab={openTab}
                trips={trips}
                batches={batches}
                onStartBooking={
                  canConvertToDesk
                    ? (batchId) =>
                        openDeskWith({
                          nonce: Date.now(),
                          leadName: '',
                          phone: '',
                          email: '',
                          batchId,
                          seatCount: 1,
                          bookingSource: 'WHATSAPP',
                          referral: '',
                        })
                    : undefined
                }
              />
              <AdminCreateMenu
                allowedTabs={allowedTabs}
                capabilities={capabilities}
                onOpenTab={(tab) => openTab(tab)}
              />
              <NotificationBell
                getToken={getValidAccessToken}
                onOpenNotification={(tab, batchId) =>
                  openTab(tab, batchId ? { batch: batchId } : undefined)
                }
              />
              {canViewDevops && (
                <button
                  type="button"
                  onClick={() => {
                    setIsTelemetryDrawerOpen(true);
                    void handleRefreshTelemetry();
                  }}
                  aria-label="Admin Telemetry"
                  className="inline-flex items-center justify-center gap-gutter-xs w-11 sm:w-auto sm:px-gutter-md min-h-[44px] md:min-h-[40px] whitespace-nowrap rounded-full bg-white border border-admin-gray-200 font-mono text-mono-sm text-admin-green-600 hover:bg-admin-gray-100 transition-colors"
                >
                  <span
                    className={`w-2 h-2 shrink-0 rounded-full ${
                      telemetry?.databaseStatus === 'connected'
                        ? 'bg-admin-green-600 motion-safe:animate-pulse'
                        : 'bg-admin-gray-300'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="hidden sm:inline">Admin Telemetry</span>
                </button>
              )}
            </div>
          </div>
          {activeWorkspace && (
            <AdminWorkspacePills
              workspace={activeWorkspace}
              activeTab={activeTab}
              onSelectTab={(tab) => openTab(tab)}
            />
          )}
        </header>

        <main
          id="admin-main-content"
          tabIndex={-1}
          className="flex-1 px-3.5 sm:px-page-margin lg:px-gutter-lg pt-4 pb-24 lg:py-gutter-lg max-w-6xl xl:max-w-[1600px] w-full mx-auto flex flex-col gap-6 xl:gap-gutter-lg outline-none"
        >
          {COMMUNITY_TABS.includes(activeTab) && communityTabs.length > 1 && (
            <div
              role="tablist"
              aria-label="Community Inbox"
              className="flex w-fit max-w-full gap-1 overflow-x-auto rounded-full border border-admin-gray-200 bg-white p-1"
            >
              {communityTabs.map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab}
                  onClick={() => openTab(tab)}
                  className={`shrink-0 rounded-full px-4 min-h-[44px] md:min-h-[34px] font-label text-label-sm transition-colors ${
                    activeTab === tab
                      ? 'bg-admin-green-50 text-admin-green-700'
                      : 'text-admin-gray-600 hover:text-admin-gray-900'
                  }`}
                >
                  {ADMIN_TAB_LABELS[tab]}
                </button>
              ))}
            </div>
          )}

          {loadError && (
            <div
              role="alert"
              className="p-gutter-md rounded-lg border border-error/40 bg-error-container/40 flex items-center justify-between gap-gutter-md"
            >
              <span className="font-body text-body-md text-error">{loadError}</span>
              <button
                type="button"
                onClick={() => void loadWorkspaceData()}
                className="px-gutter-md py-1 rounded-md bg-admin-green-700 text-white font-label text-label-sm"
              >
                Retry
              </button>
            </div>
          )}

          {isLoading ? (
            <div
              aria-busy="true"
              aria-label="Loading admin workspace"
              className="h-64 rounded-xl bg-admin-gray-50 border border-admin-gray-200 animate-pulse"
            />
          ) : (
            <AdminSectionErrorBoundary resetKey={activeTab}>
            <Suspense fallback={SECTION_FALLBACK}>
              {activeTab === 'overview' && capabilities.canViewTelemetry && (
                <AdminOverviewSection
                  batches={batches}
                  bookings={bookings}
                  getToken={getValidAccessToken}
                  showFinance={capabilities.canViewFinance}
                  canViewDevops={canViewDevops}
                  onOpenTelemetry={() => setIsTelemetryDrawerOpen(true)}
                  allowedTabs={allowedTabs}
                  onNavigate={openTab}
                  siteTitle={settings?.siteTitle}
                />
              )}

              {activeTab === 'cms' && admin.role === 'content_manager' && (
                <AttentionList
                  getToken={getValidAccessToken}
                  allowedTabs={allowedTabs}
                  onOpen={(tab, id) => openTab(tab, id ? { batch: id } : undefined)}
                />
              )}

              {activeTab === 'cms' && capabilities.canManageSettings && (
                <AdminSiteSettingsSection
                  settings={settings}
                  getToken={getValidAccessToken}
                  onSaved={(updated) => setSettings(updated)}
                  onOpenBrochureStudio={
                    capabilities.canGenerateBrochures ? () => openTab('brochures') : undefined
                  }
                />
              )}

              {activeTab === 'pages' && capabilities.canManagePages && (
                <AdminPagesSection
                  getToken={getValidAccessToken}
                  trips={trips}
                  canManageRedirects={capabilities.canManageRedirects}
                />
              )}

              {activeTab === 'gallery' && capabilities.canManageSocialGallery && (
                <AdminSocialGallerySection getToken={getValidAccessToken} />
              )}

              {activeTab === 'reviews' && capabilities.canManageReviews && (
                <AdminReviewsSection getToken={getValidAccessToken} />
              )}

              {activeTab === 'faqs' && capabilities.canManageFaqs && (
                <AdminFaqsSection getToken={getValidAccessToken} />
              )}

              {activeTab === 'questions' && capabilities.canManageQuestions && (
                <AdminQuestionsSection getToken={getValidAccessToken} />
              )}

              {activeTab === 'catalog' &&
                (capabilities.canViewTrips || capabilities.canViewCategories) && (
                  <AdminCatalogSection
                    categories={categories}
                    trips={trips}
                    canManageCategories={capabilities.canManageCategories}
                    canManageTrips={capabilities.canManageTrips}
                    canDeleteTrips={capabilities.canDeleteTrips}
                    canManageVersions={capabilities.canManageContentVersions}
                    canGenerateBrochures={capabilities.canGenerateBrochures}
                    getToken={getValidAccessToken}
                    onCategoriesChange={setCategories}
                    onTripsChange={setTrips}
                    featuredTemplate={featuredTemplate}
                    featuredBadgeLabel={featuredBadgeLabel}
                    adminId={admin.id}
                    canManageLocations={capabilities.canManageLocations}
                    canVerifyLocations={capabilities.canVerifyLocations}
                  />
                )}

              {activeTab === 'locations' && capabilities.canViewLocations && (
                <AdminLocationsSection
                  adminId={admin.id}
                  getToken={getValidAccessToken}
                  canManage={capabilities.canManageLocations}
                  canVerify={capabilities.canVerifyLocations}
                  onOpenTrips={() => openTab('catalog')}
                />
              )}

              {activeTab === 'brochures' && capabilities.canGenerateBrochures && (
                <AdminBrochureStudioSection
                  trips={trips}
                  getToken={getValidAccessToken}
                  featuredTemplate={featuredTemplate}
                  featuredBadgeLabel={featuredBadgeLabel}
                  settings={settings}
                  canManageSettings={capabilities.canManageSettings}
                  canViewAnalytics={capabilities.canViewAnalytics}
                  onSettingsSaved={setSettings}
                />
              )}

              {activeTab === 'departures' && capabilities.canViewBookings && (
                <AdminDeparturesSection
                  batchId={activeBatchId}
                  onOpenBatch={(id) => openTab('departures', { batch: id })}
                  getToken={getValidAccessToken}
                  capabilities={capabilities}
                  trips={trips}
                  onBookingsStale={() => void loadWorkspaceData({ quiet: true })}
                  onOpenBooking={(id) => openTab('bookings', { bookingId: id })}
                  onOpenBatches={
                    capabilities.canManageBatches ? () => openTab('batches') : undefined
                  }
                  role={admin.role}
                  allowedTabs={allowedTabs}
                  onOpenAttention={(tab, id) => openTab(tab, id ? { batch: id } : undefined)}
                />
              )}

              {activeTab === 'tasks' && capabilities.canViewTasks && (
                <AdminTasksSection
                  currentAdminId={admin.id}
                  canManageAllTasks={capabilities.canManageAllTasks}
                  batches={batches}
                  getToken={getValidAccessToken}
                  onOpenDeparture={(id) => openTab('departures', { batch: id })}
                />
              )}

              {activeTab === 'batches' && capabilities.canViewBatches && (
                <AdminBatchesSection
                  batches={batches}
                  trips={trips}
                  bookings={bookings}
                  canManageBatches={capabilities.canManageBatches}
                  canManageExpenses={capabilities.canManageExpenses}
                  canManageOverheads={capabilities.canManageOverheads}
                  getToken={getValidAccessToken}
                  onBatchesChange={setBatches}
                  onOpenDeparture={(id) => openTab('departures', { batch: id })}
                />
              )}

              {activeTab === 'bookings' && capabilities.canViewBookings && (
                <>
                  <AdminOnlineBookingSwitch
                    getToken={getValidAccessToken}
                    canManage={capabilities.canUpdateBookingStatus}
                    isSuperAdmin={admin.role === 'super_admin'}
                  />
                  {capabilities.canManageChangeRequests && (
                    <AdminChangeRequestsPanel getToken={getValidAccessToken} />
                  )}
                  <AdminBookingsSection
                    bookings={bookings}
                    batches={batches}
                    trips={trips}
                    whatsappTemplates={settings?.whatsappTemplates}
                    canUpdateStatus={capabilities.canUpdateBookingStatus}
                    canInitiateRefund={capabilities.canInitiateRefund}
                    canUseMessageTemplates={capabilities.canUseMessageTemplates}
                    canRecordBalance={capabilities.canRecordBalancePayments}
                    canToggleFieldOps={capabilities.canToggleFieldOps}
                    canViewIdPhotos={capabilities.canViewIdPhotos}
                    getToken={getValidAccessToken}
                    onBookingsChange={setBookings}
                    onOpenOfflineDesk={
                      capabilities.canCreateOfflineBookings && allowedTabs.includes('offline')
                        ? () => openTab('offline')
                        : undefined
                    }
                    initialSearch={bookingsInitialSearch}
                    adminId={admin.id}
                    openBookingId={activeBookingId}
                    onOpenBooking={(id) => openTab('bookings', { bookingId: id })}
                    onCloseBooking={() => openTab('bookings', { replace: true })}
                    canTransferBookings={capabilities.canTransferBookings}
                    canBulkBookingOps={capabilities.canBulkBookingOps}
                    canMarkNoShow={capabilities.canMarkNoShow}
                    canDownloadReceipts={capabilities.canDownloadReceipts}
                    canViewBilling={capabilities.canViewBilling}
                    canManageInvitations={capabilities.canCreateOfflineBookings}
                    canManageOrganizations={capabilities.canManageOrganizations}
                    canManageBilling={capabilities.canManageBilling}
                    canDownloadLeaderReceipts={capabilities.canDownloadLeaderReceipts}
                    hiddenColumns={prefs.hiddenBookingColumns}
                    onToggleColumn={toggleColumn}
                  />
                </>
              )}

              {activeTab === 'offline' && deskNotice && (
                <p role="alert" className="rounded-xl bg-amber-100 px-4 py-2.5 text-sm text-amber-800">
                  {deskNotice}
                </p>
              )}

              {activeTab === 'offline' && capabilities.canCreateOfflineBookings && (
                <AdminOfflineBookingDesk
                  batches={batches}
                  trips={trips}
                  bookings={bookings}
                  getToken={getValidAccessToken}
                  onBookingsChange={setBookings}
                  canRecordBalance={capabilities.canRecordBalancePayments}
                  canOverbook={capabilities.canManageBatches}
                  canLookupCustomers={capabilities.canLookupCustomers}
                  canManageOrganizations={capabilities.canManageOrganizations}
                  prefill={deskPrefill}
                  onPrefillBooked={(prefill) => void handlePrefillBooked(prefill)}
                  leaderAdminId={admin.role === 'trek_leader' ? admin.id : null}
                />
              )}

              {activeTab === 'offline' && capabilities.canUpdateBookingStatus && (
                <BulkBookingImport
                  batches={batches}
                  trips={trips}
                  getToken={getValidAccessToken}
                />
              )}

              {activeTab === 'promos' && capabilities.canManagePromoCodes && (
                <AdminPromoCodesSection getToken={getValidAccessToken} trips={trips} />
              )}

              {activeTab === 'waitlist' && capabilities.canManageWaitlist && (
                <AdminWaitlistSection
                  getToken={getValidAccessToken}
                  onConvertToBooking={
                    canConvertToDesk ? (entry) => openDeskWith(waitlistToPrefill(entry)) : undefined
                  }
                />
              )}

              {activeTab === 'customers' && capabilities.canManageCustomers && (
                <AdminCustomersSection
                  getToken={getValidAccessToken}
                  activeCustomerId={activeCustomerId}
                  canManageLoyalty={capabilities.canManageLoyalty}
                  onOpenCustomer={(id) => openTab('customers', { customerId: id })}
                  onCloseCustomer={() => openTab('customers', { replace: true })}
                  onOpenBooking={
                    capabilities.canViewBookings
                      ? (id) => openTab('bookings', { bookingId: id })
                      : undefined
                  }
                />
              )}

              {activeTab === 'campaigns' && capabilities.canManageCampaigns && (
                <AdminCampaignsSection
                  trips={trips}
                  getToken={getValidAccessToken}
                  canManageLoyalty={capabilities.canManageLoyalty}
                />
              )}

              {activeTab === 'leads' && capabilities.canManageLeads && (
                <AdminLeadsSection
                  trips={trips}
                  getToken={getValidAccessToken}
                  onConvertToDesk={
                    canConvertToDesk
                      ? (lead) => openDeskWith(leadToPrefill(lead, trips, batches))
                      : undefined
                  }
                  onCreateQuote={
                    capabilities.canManageQuotations
                      ? (lead) => {
                          setQuotePrefillLead(lead);
                          openTab('quotations');
                        }
                      : undefined
                  }
                />
              )}

              {activeTab === 'organizations' && capabilities.canViewOrganizations && (
                <AdminOrganizationsSection
                  getToken={getValidAccessToken}
                  canManage={capabilities.canManageOrganizations}
                />
              )}

              {activeTab === 'quotations' && capabilities.canManageQuotations && (
                <AdminQuotationsSection
                  trips={trips}
                  batches={batches}
                  getToken={getValidAccessToken}
                  prefillLead={quotePrefillLead}
                  onConsumePrefillLead={() => setQuotePrefillLead(null)}
                  onOpenInDesk={
                    canConvertToDesk
                      ? (quotation) =>
                          openDeskWith({
                            nonce: Date.now(),
                            leadName: quotation.customerName,
                            phone: quotation.customerPhone ?? '',
                            email: '',
                            batchId: quotation.batchId,
                            seatCount: Math.max(1, Math.min(quotation.seatCount, MAX_STAFF_SEATS)),
                            bookingSource: 'WHATSAPP',
                            referral: '',
                            leadId: quotation.leadId ?? undefined,
                            quotationId: quotation.id,
                            quotationReference: quotation.reference,
                            quotationRevision: quotation.revision,
                            quoteTotalInr: quotation.totalInr,
                            complimentarySeats: quotation.complimentarySeats ?? 0,
                          })
                      : undefined
                  }
                  onOpenBooking={
                    capabilities.canViewBookings
                      ? (bookingId) => openTab('bookings', { bookingId })
                      : undefined
                  }
                />
              )}

              {activeTab === 'money' && capabilities.canViewFinance && (
                <div className="flex flex-col gap-5">
                  {!capabilities.canViewTelemetry && (
                    <TodaySnapshotCards getToken={getValidAccessToken} />
                  )}
                  {admin.role === 'finance_manager' && (
                    <AttentionList
                      getToken={getValidAccessToken}
                      allowedTabs={allowedTabs}
                      onOpen={(tab, id) => openTab(tab, id ? { batch: id } : undefined)}
                    />
                  )}
                  {capabilities.canApproveExpenses && (
                    <ExpenseApprovalsPanel
                      getToken={getValidAccessToken}
                      currentAdminId={admin.id}
                      isSuperAdmin={admin.role === 'super_admin'}
                      onDecided={() => setPnlVersion((v) => v + 1)}
                    />
                  )}
                  <ReimbursementsPanel
                    getToken={getValidAccessToken}
                    currentAdminId={admin.id}
                    isSuperAdmin={admin.role === 'super_admin'}
                    canManageAll={capabilities.canApproveExpenses}
                    refreshKey={pnlVersion}
                    onPaid={() => setPnlVersion((v) => v + 1)}
                  />
                  <AdminFinancePnlPanel
                    refreshKey={pnlVersion}
                    getToken={getValidAccessToken}
                    mode="full"
                    canManageOverheads={capabilities.canManageOverheads}
                    canManageExpenses={capabilities.canManageExpenses}
                    onOpenPayroll={capabilities.canManageTeam ? () => openTab('team') : undefined}
                  />
                </div>
              )}

              {activeTab === 'invoices' && capabilities.canViewBilling && (
                <Suspense fallback={SECTION_FALLBACK}>
                  <InvoicesSection
                    getToken={getValidAccessToken}
                    trips={trips}
                    batches={batches}
                    canManageBilling={capabilities.canManageBilling}
                    onOpenBooking={
                      capabilities.canViewBookings
                        ? (bookingId) => openTab('bookings', { bookingId })
                        : undefined
                    }
                  />
                </Suspense>
              )}

              {activeTab === 'analytics' && capabilities.canViewAnalytics && (
                <Suspense fallback={SECTION_FALLBACK}>
                  <AnalyticsSection getToken={getValidAccessToken} />
                </Suspense>
              )}

              {activeTab === 'automations' && capabilities.canViewAutomations && (
                <Suspense fallback={SECTION_FALLBACK}>
                  <AutomationsSection
                    getToken={getValidAccessToken}
                    canManage={capabilities.canManageAutomations}
                  />
                </Suspense>
              )}

              {activeTab === 'business' && capabilities.canManageBillingSettings && (
                <Suspense fallback={SECTION_FALLBACK}>
                  <BusinessTaxSettings getToken={getValidAccessToken} />
                </Suspense>
              )}

              {activeTab === 'vendors' && capabilities.canManageVendors && (
                <VendorsSection getToken={getValidAccessToken} batches={batches} />
              )}

              {activeTab === 'receivables' && capabilities.canViewReceivables && (
                <ReceivablesSection
                  getToken={getValidAccessToken}
                  whatsappTemplates={settings?.whatsappTemplates}
                  onOpenBooking={
                    capabilities.canViewBookings
                      ? (bookingId) => openTab('bookings', { bookingId })
                      : undefined
                  }
                />
              )}

              {activeTab === 'reconciliation' && capabilities.canReconcilePayments && (
                <ReconciliationSection getToken={getValidAccessToken} />
              )}

              {activeTab === 'media' && capabilities.canUploadMedia && (
                <section
                  aria-labelledby="s3-media-heading"
                  className="studio-card flex flex-col"
                >
                  <div className="flex flex-col gap-1 border-b border-admin-gray-200/60 pb-4">
                    <p className="font-label text-[11px] font-semibold uppercase tracking-[0.14em] text-admin-green-800">
                      S3 media
                    </p>
                    <h2 id="s3-media-heading" className="font-headline text-headline-md text-admin-gray-900">
                      AWS S3 Media &amp; Private Document Upload
                    </h2>
                    <p className="font-body text-body-md text-admin-gray-500">
                      Upload public storefront images or private operational receipts and customer
                      documents via short-lived presigned PUT URLs.
                    </p>
                  </div>

                  <label className="flex flex-col gap-1 max-w-sm">
                    <span className="font-label text-label-sm text-admin-gray-500">
                      Upload Category
                    </span>
                    <select
                      value={mediaCategory}
                      onChange={(e) => setMediaCategory(e.target.value as UploadCategory)}
                      className="min-h-[44px] rounded-md border border-admin-gray-200 bg-white px-gutter-md font-body text-body-md"
                    >
                      {UPLOAD_CATEGORIES.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <S3UploadField
                    category={mediaCategory}
                    label="Select File for Direct S3 Upload"
                    accept="image/*,application/pdf"
                    allowLibrary={false}
                    getToken={getValidAccessToken}
                    onUploaded={(res) => {
                      setUploadedAssets((prev) => [res, ...prev]);
                      setMediaRefreshKey((k) => k + 1);
                    }}
                  />

                  {uploadedAssets.length > 0 && (
                    <div className="flex flex-col gap-gutter-xs">
                      <h3 className="font-label text-label-md text-admin-gray-900">
                        Uploaded Object Keys (Session)
                      </h3>
                      <ul className="flex flex-col gap-gutter-xs">
                        {uploadedAssets.map((item) => (
                          <li
                            key={item.objectKey}
                            className="p-gutter-sm rounded-md bg-white border border-admin-gray-200 font-mono text-mono-sm flex flex-wrap items-center justify-between gap-2"
                          >
                            <span>
                              [{item.visibility}] {item.objectKey}
                            </span>
                            {item.publicUrl && (
                              <a
                                href={item.publicUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-admin-gray-900 underline"
                              >
                                Public URL
                              </a>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {capabilities.canManageMediaLibrary && (
                    <div className="mt-6 border-t border-admin-gray-200/70 pt-6">
                      <h3 className="mb-3 font-headline text-lg font-semibold text-admin-gray-900">
                        Library Assets
                      </h3>
                      <AdminMediaLibrarySection
                        getToken={getValidAccessToken}
                        refreshKey={mediaRefreshKey}
                      />
                    </div>
                  )}
                </section>
              )}

              {activeTab === 'audit' && capabilities.canViewAuditLogs && (
                <section
                  aria-labelledby="audit-logs-heading"
                  className="bg-white border border-admin-gray-200/80 rounded-2xl p-6 sm:p-8 shadow-sm flex flex-col gap-6"
                >
                  <h2 id="audit-logs-heading" className="font-headline text-headline-md text-admin-gray-900">
                    System &amp; Security Audit Logs
                  </h2>
                  {auditLogs.length === 0 ? (
                    <p className="font-body text-body-md text-admin-gray-500">
                      No audit events recorded yet.
                    </p>
                  ) : (
                    <>
                      <div className={ADMIN_TABLE_WRAP}>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse">
                            <thead>
                              <tr className={ADMIN_TABLE_THEAD_ROW}>
                                <th className={ADMIN_TABLE_TH}>Actor</th>
                                <th className={ADMIN_TABLE_TH}>Action</th>
                                <th className={ADMIN_TABLE_TH}>Target</th>
                                <th className={`${ADMIN_TABLE_TH} text-right`}>Timestamp</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-admin-gray-100 font-mono text-mono-sm">
                              {paginateItems(auditLogs, auditPage, auditPageSize).map((entry) => (
                                <tr key={entry.id} className={ADMIN_TABLE_TR}>
                                  <td className={`${ADMIN_TABLE_TD} text-admin-gray-900`}>
                                    {entry.actorName ?? 'System'}
                                    {entry.actorRole && (
                                      <span className="ml-1.5 text-admin-gray-500">({entry.actorRole})</span>
                                    )}
                                  </td>
                                  <td className={`${ADMIN_TABLE_TD} font-semibold text-admin-gray-900`}>
                                    {entry.action}
                                  </td>
                                  <td className={`${ADMIN_TABLE_TD} text-admin-gray-600`}>
                                    {entry.resourceType}
                                    {entry.resourceId ? `:${entry.resourceId}` : ''}
                                  </td>
                                  <td className={`${ADMIN_TABLE_TD} text-right text-admin-gray-500`}>
                                    {new Date(entry.createdAt).toLocaleString('en-IN')}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                      <TablePagination
                        totalItems={auditLogs.length}
                        currentPage={auditPage}
                        pageSize={auditPageSize}
                        onPageChange={setAuditPage}
                        onPageSizeChange={setAuditPageSize}
                      />
                    </>
                  )}
                </section>
              )}

              {activeTab === 'demand' && capabilities.canViewDemand && (
                <DemandSection
                  getToken={getValidAccessToken}
                  canSeeMoney={capabilities.canManageExpenses}
                  onOpenDeparture={(id) => openTab('departures', { batch: id })}
                />
              )}

              {activeTab === 'followups' && capabilities.canViewFollowUps && (
                <FollowUpsSection getToken={getValidAccessToken} />
              )}

              {activeTab === 'credits' && capabilities.canViewTravelCredit && (
                <TravelCreditsSection
                  getToken={getValidAccessToken}
                  canCancel={capabilities.canInitiateRefund}
                  onOpenBooking={(id) => openTab('bookings', { bookingId: id })}
                />
              )}

              {activeTab === 'checks' && capabilities.canReviewFinance && (
                <FinanceChecksSection
                  getToken={getValidAccessToken}
                  onOpen={(tab, id) => {
                    const target = tab as AdminTabKey;
                    if (allowedTabs.includes(target)) {
                      openTab(target, id ? { batch: id } : undefined);
                    }
                  }}
                />
              )}

              {activeTab === 'quality' && capabilities.canViewDataQuality && (
                <ContentQualitySection
                  getToken={getValidAccessToken}
                  onOpenTrips={allowedTabs.includes('catalog') ? () => openTab('catalog') : undefined}
                />
              )}

              {activeTab === 'rules' && capabilities.canManageBusinessRules && (
                <BusinessRulesSection getToken={getValidAccessToken} trips={trips} />
              )}

              {activeTab === 'availability' && capabilities.canViewAvailability && (
                <AdminAvailabilitySection
                  getToken={getValidAccessToken}
                  currentAdminId={admin.id}
                  isSuperAdmin={admin.role === 'super_admin'}
                  canManageTeam={capabilities.canManageTeamAvailability}
                  showOwnReimbursements={!capabilities.canViewFinance}
                />
              )}

              {activeTab === 'team' && capabilities.canManageTeam && (
                <AdminTeamSection
                  getToken={getValidAccessToken}
                  currentAdminId={admin.id}
                  siteTitle={settings?.siteTitle}
                />
              )}
            </Suspense>
            </AdminSectionErrorBoundary>
          )}
        </main>
      </div>

      <AdminSessionsDrawer
        isOpen={isSessionsOpen}
        onClose={() => setIsSessionsOpen(false)}
        getToken={getValidAccessToken}
        canViewDevops={canViewDevops}
      />

      {canViewDevops && (
        <AdminTelemetryDrawer
          isOpen={isTelemetryDrawerOpen}
          telemetry={telemetry}
          error={telemetryError}
          isLoading={isTelemetryLoading}
          onRefresh={() => void handleRefreshTelemetry()}
          onClose={() => setIsTelemetryDrawerOpen(false)}
        />
      )}

      {activeWorkspace && (
        <AdminBottomNav
          workspaces={workspaces}
          activeWorkspace={activeWorkspace.key}
          onSelectWorkspace={handleSelectWorkspace}
        />
      )}
    </div>
  );
}
