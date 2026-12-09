import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminSiteSettingsSection } from '../src/components/admin/AdminSiteSettingsSection';
import type { AdminSettingsRecord } from '../src/types/admin';
import type { NavigationConfig } from '../src/types/landing';
import { normalizeNavigation, toNavigationRows } from '../src/utils/navigationDraft';

const NAVIGATION: NavigationConfig = {
  links: [
    { key: 'destinations', label: 'Destinations', showOnDesktop: true, showOnMobile: true },
    { key: 'faqs', label: 'FAQs', showOnDesktop: false, showOnMobile: true },
  ],
  desktopCta: { enabled: true, label: 'Explore Treks' },
  whatsappCta: { enabled: true, label: 'Chat on WhatsApp' },
};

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
  trustBadges: [],
  navigation: NAVIGATION,
  updatedAt: '2026-12-10T10:00:00Z',
};

const getToken = vi.fn(async () => 'token');

function mockSettingsSave() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    return new Response(JSON.stringify({ ...SETTINGS, ...body }), { status: 200 });
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('navigation draft helpers', () => {
  it('lists stored links first, then missing keys switched off', () => {
    const rows = toNavigationRows(NAVIGATION);
    expect(rows.slice(0, 2).map((r) => r.key)).toEqual(['destinations', 'faqs']);
    expect(rows).toHaveLength(7);
    expect(rows[2]).toEqual({ key: 'home', label: '', showOnDesktop: false, showOnMobile: false });
  });

  it('drops unlabelled hidden rows, trims labels and blocks unlabelled shown links', () => {
    const rows = toNavigationRows({
      ...NAVIGATION,
      links: [{ ...NAVIGATION.links[0], label: '  All   Treks ' }],
    });
    expect(normalizeNavigation({ ...NAVIGATION, links: rows }).value?.links).toEqual([
      { key: 'destinations', label: 'All Treks', showOnDesktop: true, showOnMobile: true },
    ]);
    rows[1] = { ...rows[1], showOnMobile: true };
    expect(normalizeNavigation({ ...NAVIGATION, links: rows }).error).toMatch(/label/);
    expect(
      normalizeNavigation({ ...NAVIGATION, whatsappCta: { enabled: false, label: ' ' } }).error,
    ).toMatch(/button a label/);
    expect(normalizeNavigation(null)).toEqual({ value: null, error: null });
  });
});

describe('AdminSiteSettingsSection header menu', () => {
  it('renames, reorders, places and saves menu links and buttons', async () => {
    const fetchSpy = mockSettingsSave();
    const onSaved = vi.fn();
    render(<AdminSiteSettingsSection settings={SETTINGS} getToken={getToken} onSaved={onSaved} />);

    const faqs = screen.getByTestId('nav-row-faqs');
    fireEvent.change(within(faqs).getByLabelText('Menu label for Homepage → FAQs'), {
      target: { value: 'Help' },
    });
    fireEvent.click(within(faqs).getByLabelText('Desktop'));
    fireEvent.click(screen.getByRole('button', { name: 'Move Homepage → FAQs up' }));

    const verify = screen.getByTestId('nav-row-verify_certificate');
    fireEvent.change(within(verify).getByLabelText('Menu label for Verify Certificate page'), {
      target: { value: 'Certificates' },
    });
    fireEvent.click(within(verify).getByLabelText('Mobile'));

    fireEvent.click(
      screen.getByLabelText('Mobile menu WhatsApp button (uses the WhatsApp URL above)'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)) as {
      navigation: NavigationConfig;
    };
    expect(body.navigation.links).toEqual([
      { key: 'faqs', label: 'Help', showOnDesktop: true, showOnMobile: true },
      { key: 'destinations', label: 'Destinations', showOnDesktop: true, showOnMobile: true },
      {
        key: 'verify_certificate',
        label: 'Certificates',
        showOnDesktop: false,
        showOnMobile: true,
      },
    ]);
    expect(body.navigation.whatsappCta).toEqual({ enabled: false, label: 'Chat on WhatsApp' });
  });

  it('blocks saving a shown link without a label', async () => {
    const fetchSpy = mockSettingsSave();
    render(<AdminSiteSettingsSection settings={SETTINGS} getToken={getToken} onSaved={vi.fn()} />);
    fireEvent.click(within(screen.getByTestId('nav-row-home')).getByLabelText('Mobile'));
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Give every shown menu link a label.');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
