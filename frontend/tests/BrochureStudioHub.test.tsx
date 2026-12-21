import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminBrochureStudioSection } from '../src/components/admin/AdminBrochureStudioSection';
import { AdminSiteSettingsSection } from '../src/components/admin/AdminSiteSettingsSection';
import { fetchAdminSettings, updateAdminSettings } from '../src/services/adminCmsApi';
import { fetchAdminBrochurePreview } from '../src/services/brochureApi';
import { fetchBrochureAnalytics } from '../src/services/brochureAnalyticsApi';
import type { AdminSettingsRecord, AdminTrip } from '../src/types/admin';
import { BROCHURE_TEMPLATES, type BrochureTheme } from '../src/types/brochure';

vi.mock('../src/services/brochureAnalyticsApi', () => ({
  fetchBrochureAnalytics: vi.fn(),
}));

vi.mock('../src/services/adminCmsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/adminCmsApi')>()),
  fetchAdminSettings: vi.fn(),
  updateAdminSettings: vi.fn(),
}));

vi.mock('../src/services/brochureApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/brochureApi')>()),
  fetchAdminBrochurePreview: vi.fn(),
}));

const getToken = () => Promise.resolve('tok');

const TRIP: AdminTrip = {
  id: 'trip-1',
  slug: 'netravathi-peak',
  title: 'Netravathi Peak Trek',
  locationSummary: 'Chikmagalur',
  durationLabel: '2D/1N',
  difficulty: 'Moderate',
  shortDescription: null,
  description: null,
  basePriceInr: 2599,
  originalPriceInr: null,
  coverImageUrl: 'https://cdn.example.com/cover.jpg',
  coverImageAlt: 'Cover',
  categoryIds: [],
  isFeatured: false,
  isPublished: true,
  brochureTheme: 'COASTAL_MONSOON',
  brochureCoverLayout: 'FULL_BLEED',
  createdAt: '2026-12-08T10:00:00Z',
  updatedAt: '2026-12-08T10:00:00Z',
};

const DRAFT_TRIP: AdminTrip = {
  ...TRIP,
  id: 'trip-draft',
  slug: 'draft-trek',
  title: 'Draft Trek',
  isPublished: false,
};

const SETTINGS: AdminSettingsRecord = {
  id: 1,
  siteTitle: 'Raw Escape',
  tagline: 'Tours',
  logoUrl: null,
  footerSummary: 'Footer',
  whatsappUrl: null,
  contactEmail: 'hello@rawescape.in',
  contactPhone: '+91 90000 00000',
  socialLinks: [],
  announcementMessage: null,
  announcementCtaLabel: null,
  announcementCtaHref: null,
  announcementVisible: false,
  heroHeadline: 'Walk above the clouds',
  heroSubheadline: 'Small-batch treks',
  heroImageUrl: '/media/hero.jpg',
  heroImageAlt: 'Misty ridge',
  heroCtaLabel: 'Explore Treks',
  heroCtaHref: '/destinations',
  sectionsConfig: [{ key: 'hero', visible: true, order: 1 }],
  socialGallery: null,
  trustBadges: [],
  brochureTermsAndConditions: ['Carry valid ID.'],
  brochureCancellationPolicy: { intro: 'Standard policy.', items: ['30+ days: 90%'] },
  brochurePhones: ['+91 98470 00000'],
  brochureEmail: 'desk@rawescape.in',
  brochureWebsite: 'https://rawescape.in',
  brochureWatermarkOpacity: 0.06,
  featuredBrochureTemplate: 'EMERALD_EXPEDITION',
  featuredBrochureBadgeLabel: 'Top Pick',
  brochureSectionEnabled: true,
  brochurePickerTemplates: null,
  brochureSectionCopy: null,
  brochurePresentation: {
    displayMode: 'ALL',
    alternativesCount: 3,
    showEditionDescriptions: false,
  },
  updatedAt: '2026-12-08T10:00:00Z',
};

describe('Brochure Studio hub', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchAdminSettings).mockResolvedValue(SETTINGS);
    vi.mocked(updateAdminSettings).mockImplementation(async (_tok, payload) => ({
      ...SETTINGS,
      ...payload,
      updatedAt: '2026-12-08T12:00:00Z',
    }));
    vi.mocked(fetchAdminBrochurePreview).mockResolvedValue('<html><body>Preview</body></html>');
    vi.mocked(fetchBrochureAnalytics).mockResolvedValue({
      dateFrom: '2026-11-22',
      dateTo: '2026-12-21',
      total: 12,
      previousTotal: 6,
      byEdition: [
        { edition: 'DESERT_ROYAL', label: 'Desert Royal', downloads: 9, share: 75 },
        { edition: 'EMERALD_EXPEDITION', label: 'Emerald Expedition', downloads: 3, share: 25 },
      ],
      byTrip: [],
      bySource: [],
      daily: [{ day: '2026-12-21', downloads: 12 }],
      measurement: 'Counts successful PDF downloads.',
    });
  });

  it('shows only Create & customize without canManageSettings', () => {
    render(
      <AdminBrochureStudioSection
        trips={[TRIP]}
        getToken={getToken}
        settings={SETTINGS}
        canManageSettings={false}
        onSettingsSaved={vi.fn()}
      />,
    );

    expect(screen.getByText('Design brochures and control what customers can download.')).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Create & customize']);
    expect(screen.queryByTestId('sticky-save-bar')).not.toBeInTheDocument();
  });

  it('shows all four tabs with canManageSettings and merges saves onto fresh server settings', async () => {
    const onSaved = vi.fn();
    vi.mocked(fetchAdminSettings).mockResolvedValue({
      ...SETTINGS,
      siteTitle: 'Raw Escape Updated On Server',
    });

    render(
      <AdminBrochureStudioSection
        trips={[TRIP]}
        getToken={getToken}
        settings={SETTINGS}
        canManageSettings
        onSettingsSaved={onSaved}
      />,
    );

    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual([
      'Create & customize',
      'Customer settings',
      'Editions',
      'Branding',
    ]);

    fireEvent.click(screen.getByRole('tab', { name: 'Customer settings' }));
    expect(document.querySelector('[data-slot="customer-preview"]')).not.toBeNull();
    expect(screen.getByText('Use {trip} for the trip name.')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Hidden editions cannot be downloaded from the website; the display mode only changes how the allowed ones are shown.',
      ),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Section heading'), {
      target: { value: 'Downloadable Guide' },
    });
    // Switch display mode to Recommended + alternatives -> Alternatives count appears.
    expect(screen.queryByLabelText('Alternatives count')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /Recommended \+ alternatives/ }));
    fireEvent.change(screen.getByLabelText('Alternatives count'), { target: { value: '4' } });

    // Switching tabs keeps the unsaved draft.
    fireEvent.click(screen.getByRole('tab', { name: 'Branding' }));
    expect(screen.getByTestId('unsaved-indicator')).toHaveTextContent('Unsaved changes');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save brochure settings' }));
    });

    expect(fetchAdminSettings).toHaveBeenCalledTimes(1);
    expect(updateAdminSettings).toHaveBeenCalledWith(
      'tok',
      expect.objectContaining({
        siteTitle: 'Raw Escape Updated On Server',
        brochureSectionCopy: expect.objectContaining({ heading: 'Downloadable Guide' }),
        brochurePresentation: {
          displayMode: 'RECOMMENDED_PLUS_ALTERNATIVES',
          alternativesCount: 4,
          showEditionDescriptions: false,
        },
      }),
    );
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('keeps the draft and shows an alert when save fails', async () => {
    vi.mocked(updateAdminSettings).mockRejectedValueOnce(new Error('Server unavailable'));

    render(
      <AdminBrochureStudioSection
        trips={[TRIP]}
        getToken={getToken}
        settings={SETTINGS}
        canManageSettings
        onSettingsSaved={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Customer settings' }));
    fireEvent.change(screen.getByLabelText('Section heading'), {
      target: { value: 'Kept After Failure' },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save brochure settings' }));
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Server unavailable');
    expect(screen.getByLabelText('Section heading')).toHaveValue('Kept After Failure');
    expect(screen.getByTestId('unsaved-indicator')).toBeInTheDocument();
  });

  it('manages edition visibility, order, Top Pick guard, unknown keys, reset, and HTML preview', async () => {
    render(
      <AdminBrochureStudioSection
        trips={[TRIP, DRAFT_TRIP]}
        getToken={getToken}
        settings={{
          ...SETTINGS,
          brochurePickerTemplates: [
            'EMERALD_EXPEDITION',
            'DESERT_ROYAL',
            'UNKNOWN_THEME' as BrochureTheme,
            'DESERT_ROYAL',
          ],
        }}
        canManageSettings
        onSettingsSaved={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Editions' }));
    expect(
      screen.getByText(`${BROCHURE_TEMPLATES.length} editions · 2 customer-visible`),
    ).toBeInTheDocument();

    // Trip selector lists published trips only.
    const tripSelect = screen.getByLabelText('Preview trip');
    expect(within(tripSelect).getByRole('option', { name: 'Netravathi Peak Trek' })).toBeInTheDocument();
    expect(within(tripSelect).queryByRole('option', { name: 'Draft Trek' })).not.toBeInTheDocument();

    // Blocking rule: cannot hide current Top Pick (Emerald Expedition).
    fireEvent.click(screen.getByRole('switch', { name: 'Emerald Expedition customer visible' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Choose another Top Pick before hiding this edition.',
    );

    // Reorder Desert Royal earlier -> #1 of 2.
    expect(screen.getByText('#2 of 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Move Desert Royal earlier' }));

    // Hidden edition's "Set as Top Pick" is disabled.
    const alpineCard = screen.getByRole('heading', { name: 'Alpine Snow' }).closest('li')!;
    expect(within(alpineCard).getByRole('button', { name: 'Set as Top Pick' })).toBeDisabled();

    // Set Desert Royal as Top Pick, then hide Emerald Expedition.
    const desertCard = screen.getByRole('heading', { name: 'Desert Royal' }).closest('li')!;
    fireEvent.click(within(desertCard).getByRole('button', { name: 'Set as Top Pick' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Emerald Expedition customer visible' }));
    expect(
      screen.getByText(`${BROCHURE_TEMPLATES.length} editions · 1 customer-visible`),
    ).toBeInTheDocument();

    // Preview renders sandboxed iframe dialog (HTML only).
    fireEvent.click(within(desertCard).getByRole('button', { name: 'Preview' }));
    await waitFor(() =>
      expect(screen.getByRole('dialog', { name: 'Preview Desert Royal' })).toBeInTheDocument(),
    );
    const iframe = await screen.findByTitle('Brochure preview: Desert Royal');
    expect(iframe).toHaveAttribute('sandbox', '');
    expect(iframe).toHaveAttribute('srcdoc', '<html><body>Preview</body></html>');
    expect(fetchAdminBrochurePreview).toHaveBeenCalledWith(
      'tok',
      'trip-1',
      { template: 'desert_royal' },
      expect.any(AbortSignal),
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Reset to default sends null.
    fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save brochure settings' }));
    });
    expect(updateAdminSettings).toHaveBeenCalledWith(
      'tok',
      expect.objectContaining({
        featuredBrochureTemplate: 'DESERT_ROYAL',
        brochurePickerTemplates: null,
      }),
    );
  });

  it('shows the moved card in Site CMS Integrations and calls onOpenBrochureStudio', () => {
    const onOpenBrochureStudio = vi.fn();
    const { rerender } = render(
      <AdminSiteSettingsSection
        settings={SETTINGS}
        getToken={getToken}
        onSaved={vi.fn()}
        onOpenBrochureStudio={onOpenBrochureStudio}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Integrations' }));
    const card = screen.getByTestId('brochure-settings-moved-card');
    expect(within(card).getByRole('heading', { name: 'Brochure settings have moved' })).toBeInTheDocument();
    expect(card).toHaveTextContent(
      'Manage customer downloads, editions, branding and brochure policies in Trips → Brochure Studio.',
    );
    fireEvent.click(within(card).getByRole('button', { name: 'Open Brochure Studio →' }));
    expect(onOpenBrochureStudio).toHaveBeenCalledTimes(1);

    rerender(
      <AdminSiteSettingsSection settings={SETTINGS} getToken={getToken} onSaved={vi.fn()} />,
    );
    expect(screen.queryByRole('button', { name: 'Open Brochure Studio →' })).not.toBeInTheDocument();
  });

  it('shows the Analytics tab and edition download counts only with canViewAnalytics', async () => {
    const { rerender } = render(
      <AdminBrochureStudioSection
        trips={[TRIP]}
        getToken={getToken}
        settings={SETTINGS}
        canManageSettings
        canViewAnalytics={false}
        onSettingsSaved={vi.fn()}
      />,
    );

    expect(screen.queryByRole('tab', { name: 'Analytics' })).not.toBeInTheDocument();
    expect(fetchBrochureAnalytics).not.toHaveBeenCalled();

    rerender(
      <AdminBrochureStudioSection
        trips={[TRIP]}
        getToken={getToken}
        settings={SETTINGS}
        canManageSettings
        canViewAnalytics
        onSettingsSaved={vi.fn()}
      />,
    );

    expect(screen.getByRole('tab', { name: 'Analytics' })).toBeInTheDocument();
    expect(fetchBrochureAnalytics).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: 'Editions' }));
    await waitFor(() => {
      expect(screen.getByText('9 downloads · 30 days')).toBeInTheDocument();
    });
    expect(screen.getByText('3 downloads · 30 days')).toBeInTheDocument();
    expect(screen.getAllByText('0 downloads · 30 days').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('tab', { name: 'Analytics' }));
    expect(screen.queryByTestId('sticky-save-bar')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Brochure downloads' })).toBeInTheDocument();
    await waitFor(() => expect(fetchBrochureAnalytics).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('tab', { name: 'Editions' }));
    await waitFor(() => expect(fetchBrochureAnalytics).toHaveBeenCalledTimes(3));
  });
});
