import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminSiteSettingsSection } from '../src/components/admin/AdminSiteSettingsSection';
import type { AdminSettingsRecord } from '../src/types/admin';
import { MAX_TRUST_BADGES, normalizeTrustBadges } from '../src/utils/trustBadges';

const SETTINGS: AdminSettingsRecord = {
  id: 1,
  siteTitle: 'Raw Escape',
  tagline: '',
  logoUrl: null,
  footerSummary: '',
  whatsappUrl: null,
  contactEmail: null,
  contactPhone: null,
  socialLinks: [],
  announcementMessage: null,
  announcementCtaLabel: null,
  announcementCtaHref: null,
  announcementVisible: false,
  heroHeadline: null,
  heroSubheadline: null,
  heroImageUrl: null,
  heroImageAlt: null,
  heroCtaLabel: null,
  heroCtaHref: null,
  sectionsConfig: [],
  socialGallery: null,
  trustBadges: ['Kerala departures'],
  updatedAt: '2026-12-08T10:00:00Z',
};

const getToken = vi.fn(async () => 'token');

function mockSettingsSave() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    return new Response(JSON.stringify({ ...SETTINGS, ...body }), { status: 200 });
  });
}

function sentBody(spy: ReturnType<typeof mockSettingsSave>): Record<string, unknown> {
  return JSON.parse(String(spy.mock.calls[0][1]?.body)) as Record<string, unknown>;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('normalizeTrustBadges', () => {
  it('collapses whitespace and drops empty rows', () => {
    expect(normalizeTrustBadges(['  Small   groups ', '', '   '])).toEqual({
      value: ['Small groups'],
      error: null,
    });
  });

  it('rejects duplicates, over-long labels, and too many badges', () => {
    expect(normalizeTrustBadges(['Kerala', 'kerala']).error).toMatch(/Duplicate/);
    expect(normalizeTrustBadges(['x'.repeat(81)]).error).toMatch(/at most 80/);
    const tooMany = Array.from({ length: MAX_TRUST_BADGES + 1 }, (_, i) => `Badge ${i}`);
    expect(normalizeTrustBadges(tooMany).error).toMatch(/At most 8/);
  });
});

describe('AdminSiteSettingsSection trust badges', () => {
  it('adds, edits, removes, and saves trust badges in order', async () => {
    const fetchSpy = mockSettingsSave();
    const onSaved = vi.fn();
    render(<AdminSiteSettingsSection settings={SETTINGS} getToken={getToken} onSaved={onSaved} />);

    expect(screen.getByLabelText('Trust badge 1')).toHaveValue('Kerala departures');

    fireEvent.click(screen.getByRole('button', { name: 'Add Trust Badge' }));
    fireEvent.change(screen.getByLabelText('Trust badge 2'), {
      target: { value: ' Malayalam-speaking  guides ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add Trust Badge' }));
    fireEvent.change(screen.getByLabelText('Trust badge 3'), {
      target: { value: 'Group discounts' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remove trust badge 1' }));
    // An empty extra row is ignored on save.
    fireEvent.click(screen.getByRole('button', { name: 'Add Trust Badge' }));

    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(sentBody(fetchSpy).trustBadges).toEqual(['Malayalam-speaking guides', 'Group discounts']);
  });

  it('blocks duplicate badges before calling the API', async () => {
    const fetchSpy = mockSettingsSave();
    render(<AdminSiteSettingsSection settings={SETTINGS} getToken={getToken} onSaved={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Add Trust Badge' }));
    fireEvent.change(screen.getByLabelText('Trust badge 2'), {
      target: { value: 'KERALA departures' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Duplicate trust badge');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('caps the editor at the maximum number of badges', () => {
    render(
      <AdminSiteSettingsSection
        settings={{
          ...SETTINGS,
          trustBadges: Array.from({ length: MAX_TRUST_BADGES }, (_, i) => `Badge ${i}`),
        }}
        getToken={getToken}
        onSaved={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Add Trust Badge' })).toBeDisabled();
  });

  it('shows an empty-state hint when no badges are configured', () => {
    render(
      <AdminSiteSettingsSection
        settings={{ ...SETTINGS, trustBadges: [] }}
        getToken={getToken}
        onSaved={vi.fn()}
      />,
    );

    expect(screen.getByText(/No trust badges yet/)).toBeInTheDocument();
  });
});
