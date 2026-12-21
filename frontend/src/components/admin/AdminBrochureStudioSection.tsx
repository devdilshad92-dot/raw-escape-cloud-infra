import { FileText } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import type { AdminSettingsRecord, AdminTrip } from '../../types/admin';
import { themeTemplateKey, type BrochureTemplateKey } from '../../types/brochure';
import { AdminBrochureBrandingFieldset } from './AdminBrochureBrandingFieldset';
import { BrochureStudioModal } from './BrochureStudioModal';
import { StickySaveBar, StudioSubTabs, StudioTabPanel, type SubTab } from './StudioControls';
import { BrochureAnalyticsPanel } from './brochureStudio/BrochureAnalyticsPanel';
import { BrochureCustomerSettingsPanel } from './brochureStudio/BrochureCustomerSettingsPanel';
import { BrochureEditionsPanel } from './brochureStudio/BrochureEditionsPanel';
import { useBrochureSettingsDraft } from './brochureStudio/useBrochureSettingsDraft';

interface AdminBrochureStudioSectionProps {
  trips: AdminTrip[];
  getToken: () => Promise<string | null>;
  featuredTemplate?: BrochureTemplateKey | null;
  featuredBadgeLabel?: string | null;
  settings?: AdminSettingsRecord | null;
  canManageSettings?: boolean;
  canViewAnalytics?: boolean;
  onSettingsSaved?: (updated: AdminSettingsRecord) => void;
}

type BrochureHubTab = 'studio' | 'customer' | 'editions' | 'branding' | 'analytics';

const STUDIO_TAB: SubTab<BrochureHubTab> = { key: 'studio', label: 'Create & customize' };
const SETTINGS_TABS: SubTab<BrochureHubTab>[] = [
  { key: 'customer', label: 'Customer settings' },
  { key: 'editions', label: 'Editions' },
  { key: 'branding', label: 'Branding' },
];
const ANALYTICS_TAB: SubTab<BrochureHubTab> = { key: 'analytics', label: 'Analytics' };

const noopSaved = () => {};

/**
 * Trips › Brochure Studio hub: per-trip brochure designer plus (for settings managers)
 * customer download settings, edition visibility/order, and printed branding.
 */
export function AdminBrochureStudioSection({
  trips,
  getToken,
  featuredTemplate = null,
  featuredBadgeLabel = null,
  settings = null,
  canManageSettings = false,
  canViewAnalytics = false,
  onSettingsSaved,
}: AdminBrochureStudioSectionProps) {
  const [openTrip, setOpenTrip] = useState<AdminTrip | null>(null);
  const [activeTab, setActiveTab] = useState<BrochureHubTab>('studio');
  const tabIds = useId().replace(/:/g, '');

  const showSettingsTabs = canManageSettings && settings !== null;
  const tabs: SubTab<BrochureHubTab>[] = [
    STUDIO_TAB,
    ...(showSettingsTabs ? SETTINGS_TABS : []),
    ...(canViewAnalytics ? [ANALYTICS_TAB] : []),
  ];
  const isSettingsTab =
    showSettingsTabs &&
    (activeTab === 'customer' || activeTab === 'editions' || activeTab === 'branding');

  useEffect(() => {
    if (activeTab === 'analytics' && !canViewAnalytics) {
      setActiveTab('studio');
    } else if (
      (activeTab === 'customer' || activeTab === 'editions' || activeTab === 'branding') &&
      !showSettingsTabs
    ) {
      setActiveTab('studio');
    }
  }, [activeTab, canViewAnalytics, showSettingsTabs]);

  const { draft, update, dirty, saving, error, status, reset, save } = useBrochureSettingsDraft({
    settings,
    getToken,
    onSaved: onSettingsSaved ?? noopSaved,
  });

  const effectiveFeaturedTemplate: BrochureTemplateKey | null =
    settings?.featuredBrochureTemplate
      ? themeTemplateKey(settings.featuredBrochureTemplate)
      : featuredTemplate;
  const effectiveFeaturedBadgeLabel =
    settings?.featuredBrochureBadgeLabel ?? featuredBadgeLabel;

  return (
    <section
      aria-labelledby="brochure-studio-heading"
      className={`studio-card flex flex-col gap-4 ${isSettingsTab ? 'pb-40 lg:pb-24 xl:pb-8' : ''}`.trim()}
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2
            id="brochure-studio-heading"
            className="font-admin-display text-[22px] leading-7 font-bold tracking-tight text-admin-gray-900"
          >
            Brochure Studio
          </h2>
          <p className="mt-1 font-body text-body-md text-admin-gray-600">
            Design brochures and control what customers can download.
          </p>
        </div>
        {showSettingsTabs && dirty && (
          <span
            data-testid="unsaved-indicator"
            className="inline-flex items-center gap-1.5 rounded-full bg-warning-container px-3 py-1 font-mono text-[12px] font-medium text-warning"
          >
            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-warning" />
            Unsaved changes
          </span>
        )}
      </div>

      <StudioSubTabs
        label="Brochure Studio sections"
        tabs={tabs}
        value={activeTab}
        onChange={setActiveTab}
        idBase={tabIds}
      />

      <StudioTabPanel idBase={tabIds} tabKey="studio" active={activeTab === 'studio'}>
        {trips.length === 0 ? (
          <p className="rounded-xl border border-dashed border-admin-gray-300 p-4 text-center text-sm text-admin-gray-500">
            No destinations yet. Add one under Trips &amp; Itineraries first.
          </p>
        ) : (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {trips.map((trip) => (
              <li
                key={trip.id}
                className="flex min-w-0 items-center gap-3 rounded-2xl border border-admin-gray-200 bg-white p-4"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-admin-green-50 text-admin-green-600">
                  <FileText className="h-5 w-5" strokeWidth={1.8} aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-admin-gray-900">
                    {trip.title}
                  </span>
                  <span className="block truncate font-mono text-[12px] text-admin-gray-500">
                    {[trip.locationSummary, trip.durationLabel].filter(Boolean).join(' • ')}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setOpenTrip(trip)}
                  aria-label={`Open brochure studio for ${trip.title}`}
                  className="min-h-[44px] shrink-0 rounded-xl border border-admin-gray-200 bg-white px-3.5 text-sm font-semibold text-admin-gray-900 hover:bg-admin-gray-100"
                >
                  Open
                </button>
              </li>
            ))}
          </ul>
        )}
      </StudioTabPanel>

      {showSettingsTabs && (
        <>
          <StudioTabPanel idBase={tabIds} tabKey="customer" active={activeTab === 'customer'}>
            <BrochureCustomerSettingsPanel
              draft={draft}
              onChange={update}
              trips={trips}
              getToken={getToken}
              previewActive={activeTab === 'customer'}
            />
          </StudioTabPanel>

          <StudioTabPanel idBase={tabIds} tabKey="editions" active={activeTab === 'editions'}>
            <BrochureEditionsPanel
              draft={draft}
              onChange={update}
              trips={trips}
              getToken={getToken}
              onOpenInStudio={setOpenTrip}
              canViewAnalytics={canViewAnalytics && activeTab === 'editions'}
            />
          </StudioTabPanel>

          <StudioTabPanel idBase={tabIds} tabKey="branding" active={activeTab === 'branding'}>
            <div className="rounded-xl border border-admin-gray-200 bg-white p-4 sm:p-5">
              <AdminBrochureBrandingFieldset draft={draft} onChange={update} />
            </div>
          </StudioTabPanel>

          {isSettingsTab && (
            <StickySaveBar>
              <div className="mr-auto min-w-0" aria-live="polite">
                {dirty && !status && !error && (
                  <p className="font-body text-body-sm text-warning">Unsaved brochure changes</p>
                )}
                {status && (
                  <p role="status" className="font-body text-body-md text-success">
                    {status}
                  </p>
                )}
                {error && (
                  <p role="alert" className="font-body text-body-md text-error">
                    {error}
                  </p>
                )}
              </div>
              <button
                type="button"
                disabled={!dirty || saving}
                onClick={reset}
                className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-4 font-label text-label-sm text-admin-gray-900 hover:bg-admin-gray-50 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700"
              >
                Discard changes
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void save()}
                className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl bg-admin-green-700 text-white font-label text-label-lg shadow-sm hover:bg-admin-green-800 disabled:opacity-60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700 focus-visible:ring-offset-2"
              >
                {saving ? 'Saving...' : 'Save brochure settings'}
              </button>
            </StickySaveBar>
          )}
        </>
      )}

      {canViewAnalytics && (
        <StudioTabPanel idBase={tabIds} tabKey="analytics" active={activeTab === 'analytics'}>
          <BrochureAnalyticsPanel active={activeTab === 'analytics'} trips={trips} getToken={getToken} />
        </StudioTabPanel>
      )}

      {openTrip && (
        <BrochureStudioModal
          trip={openTrip}
          getToken={getToken}
          onClose={() => setOpenTrip(null)}
          featuredTemplate={effectiveFeaturedTemplate}
          featuredBadgeLabel={effectiveFeaturedBadgeLabel}
        />
      )}
    </section>
  );
}
