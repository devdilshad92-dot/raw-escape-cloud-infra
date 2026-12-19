import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminSiteSettingsSection } from '../src/components/admin/AdminSiteSettingsSection';
import { BrochureStudioModal } from '../src/components/admin/BrochureStudioModal';
import { LivePreviewFrame } from '../src/components/admin/LivePreviewFrame';
import { BrochureTemplatePicker } from '../src/components/brochure/BrochureTemplatePicker';
import { EditorialHeading } from '../src/components/common/EditorialHeading';
import { BrochureDownload } from '../src/components/destinations/BrochureDownload';
import { updateAdminSettings } from '../src/services/adminCmsApi';
import type { AdminSettingsRecord, AdminTrip } from '../src/types/admin';
import { BROCHURE_TEMPLATES, themeTemplateKey } from '../src/types/brochure';
import { buildBrochureRequest, initialBrochureForm } from '../src/utils/brochureForm';

vi.mock('../src/services/adminCmsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/adminCmsApi')>()),
  updateAdminSettings: vi.fn(),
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

const RECORD: AdminSettingsRecord = {
  id: 1,
  siteTitle: 'Raw Escape',
  tagline: 'Tours',
  logoUrl: null,
  footerSummary: 'Footer',
  whatsappUrl: null,
  contactEmail: 'hello@rawescape.in',
  contactPhone: '+91 90000 00000',
  socialLinks: [],
  announcementMessage: 'Monsoon batches open',
  announcementCtaLabel: '',
  announcementCtaHref: '',
  announcementVisible: false,
  heroHeadline: 'Walk above the clouds',
  heroSubheadline: 'Small-batch treks',
  heroImageUrl: '/media/hero.jpg',
  heroImageAlt: 'Ridge at dawn',
  heroCtaLabel: 'Explore Treks',
  heroCtaHref: '/destinations',
  sectionsConfig: [
    { key: 'hero', visible: true, order: 1 },
    { key: 'reviews', visible: true, order: 2 },
    { key: 'faqs', visible: true, order: 3 },
  ],
  socialGallery: null,
  trustBadges: [],
  heroSlides: [],
  heroAutoplayMs: 5000,
  animationPreset: 'CINEMATIC',
  featuredBrochureTemplate: 'HIMALAYAN_SUNRISE',
  featuredBrochureBadgeLabel: "Editor's Choice",
  updatedAt: '2026-12-10T10:00:00Z',
};

const PREVIEW_HTML = '<!DOCTYPE html><html><body><h1>Preview</h1></body></html>';

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('brochure template picker', () => {
  it('lists every template and marks the CMS Top Pick with its label', () => {
    const onChange = vi.fn();
    render(
      <BrochureTemplatePicker
        value="emerald_expedition"
        onChange={onChange}
        featured="nomad_journal"
        badgeLabel="Editor's Choice"
      />,
    );
    expect(BROCHURE_TEMPLATES).toHaveLength(11);
    expect(screen.getAllByRole('radio')).toHaveLength(11);
    const badges = screen.getAllByTestId('top-pick-badge');
    expect(badges).toHaveLength(1);
    expect(badges[0]).toHaveTextContent("Editor's Choice");
    expect(badges[0].closest('label')).toHaveTextContent('Nomad Journal');

    fireEvent.click(screen.getByLabelText(/Misty Highlands/));
    expect(onChange).toHaveBeenCalledWith('misty_highlands');
  });

  it('falls back to "Top Pick" and maps saved themes to template keys', () => {
    render(<BrochureTemplatePicker value="desert_royal" onChange={vi.fn()} featured="desert_royal" />);
    expect(screen.getByTestId('top-pick-badge')).toHaveTextContent('Top Pick');
    expect(themeTemplateKey('COASTAL_MONSOON')).toBe('coastal_monsoon');
    expect(themeTemplateKey('UNKNOWN')).toBe('emerald_expedition');
  });
});

describe('public Trip Brochure selector', () => {
  beforeEach(() => {
    Object.defineProperty(URL, 'createObjectURL', { value: vi.fn(() => 'blob:x'), configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  it('puts the featured edition first with its badge and downloads it', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Blob(['%PDF-1.7']), {
        status: 200,
        headers: { 'Content-Disposition': 'attachment; filename="x.pdf"' },
      }),
    );
    render(
      <BrochureDownload
        slug="netravathi-peak"
        tripTitle="Netravathi Peak Trek"
        featuredTemplate="NOMAD_JOURNAL"
        featuredBadgeLabel="Top Pick"
      />,
    );
    const radios = screen.getAllByRole('radio');
    // The trip's own edition + ten templates; Raw Escape Signature stays out until featured.
    expect(radios).toHaveLength(11);
    expect(screen.queryByLabelText(/Raw Escape Signature/)).not.toBeInTheDocument();
    expect(radios[1]).toHaveAttribute('value', 'nomad_journal');
    expect(within(radios[1].closest('label')!).getByTestId('top-pick-badge')).toHaveTextContent('Top Pick');

    fireEvent.click(radios[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Download Luxury Brochure (PDF)' }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    expect(String(fetchSpy.mock.calls[0][0])).toContain('template=nomad_journal');
  });

  it('shows no badge when the CMS has not chosen a featured edition', () => {
    render(<BrochureDownload slug="netravathi-peak" tripTitle="Netravathi Peak Trek" />);
    expect(screen.queryByTestId('top-pick-badge')).not.toBeInTheDocument();
  });
});

describe('Brochure Studio customizer controls', () => {
  it('starts from the saved theme and layout and validates new overrides', () => {
    const form = initialBrochureForm(TRIP);
    expect(form.template).toBe('coastal_monsoon');
    expect(form.coverLayout).toBe('FULL_BLEED');

    const ok = buildBrochureRequest({
      ...form,
      coverTagline: '  A   monsoon   escape ',
      routeLabel: 'Mangalore → Kudremukh',
      showWatermark: false,
      watermarkOpacity: 0.125,
      quoteValidUntil: '2027-01-31',
    });
    expect(ok.ok && ok.request).toMatchObject({
      coverTagline: 'A monsoon escape',
      routeLabel: 'Mangalore → Kudremukh',
      showWatermark: false,
      watermarkOpacity: 0.13,
      quoteValidUntil: '2027-01-31',
    });

    const bad = buildBrochureRequest({ ...form, watermarkOpacity: 0.5, coverTagline: 'x'.repeat(201) });
    expect(bad.ok).toBe(false);
    expect(!bad.ok && Object.keys(bad.errors).sort()).toEqual(['coverTagline', 'watermarkOpacity']);
  });

  it('sends layout, accent preset, watermark, cover copy and quotation fields to the preview', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(PREVIEW_HTML, { status: 200 }));
    render(
      <BrochureStudioModal
        trip={TRIP}
        getToken={async () => 'token'}
        onClose={vi.fn()}
        featuredTemplate="himalayan_sunrise"
        featuredBadgeLabel="Top Pick"
      />,
    );
    await screen.findByTitle('Brochure preview', {}, { timeout: 2000 });

    const dialog = screen.getByRole('dialog', { name: 'Brochure Studio' });
    const picker = within(dialog).getByTestId('brochure-template-picker');
    expect(within(picker).getAllByRole('radio')).toHaveLength(11);
    expect(within(dialog).getByTestId('top-pick-badge').closest('label')).toHaveTextContent(
      'Himalayan Sunrise',
    );
    // Mobile Editor | Live Preview switch.
    expect(within(dialog).getByRole('button', { name: 'Live Preview' })).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByRole('button', { name: 'Editorial collage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Accent Copper leaf' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Logo watermark' }));
    fireEvent.change(screen.getByLabelText('Cover tagline'), { target: { value: 'Rain-washed ridges' } });
    fireEvent.change(screen.getByLabelText('Cover route'), { target: { value: 'Kudremukh loop' } });
    fireEvent.change(screen.getByLabelText('Client name'), { target: { value: 'Team Acme' } });
    fireEvent.change(screen.getByLabelText('Custom quote price (₹ per person)'), { target: { value: '2299' } });
    fireEvent.change(screen.getByLabelText('Offer valid until'), { target: { value: '2027-01-31' } });
    fireEvent.click(screen.getByRole('switch', { name: 'Packing checklist' }));

    const previews = () => fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/brochure/preview'));
    await waitFor(() => expect(previews().length).toBeGreaterThanOrEqual(2), { timeout: 2000 });
    const body = JSON.parse(String(previews().at(-1)![1]?.body));
    expect(body).toMatchObject({
      template: 'coastal_monsoon',
      coverLayout: 'EDITORIAL_COLLAGE',
      accentColorHex: '#B06A3B',
      showWatermark: false,
      coverTagline: 'Rain-washed ridges',
      routeLabel: 'Kudremukh loop',
      preparedFor: 'Team Acme',
      customPriceInr: 2299,
      quoteValidUntil: '2027-01-31',
      showPackingList: true,
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Live Preview' }));
    expect(within(dialog).getByRole('button', { name: 'Live Preview' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: 'Brochure preview' }).className).toContain('flex');
    expect(screen.getByRole('form', { name: 'Brochure options' }).className).toContain('hidden lg:flex');
  });
});

describe('Site & Hero CMS studio', () => {
  async function renderSettings() {
    vi.mocked(updateAdminSettings).mockResolvedValue(RECORD);
    render(
      <MemoryRouter>
        <AdminSiteSettingsSection settings={RECORD} getToken={getToken} onSaved={vi.fn()} />
      </MemoryRouter>,
    );
    // Let the preview iframe attach (its load event updates state).
    await act(async () => {});
  }

  function previewDoc(): Document {
    const frame = screen.getByTitle(/^Hero preview,/) as HTMLIFrameElement;
    return frame.contentDocument!;
  }

  it('switches between the three sub-tabs while keeping every panel mounted', async () => {
    await renderSettings();
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual([
      'Brand & Homepage',
      'Booking Tools & Growth',
      'Integrations & Brochure',
    ]);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(tabs[2]);
    expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
    const panels = screen.getAllByRole('tabpanel', { hidden: true });
    expect(panels).toHaveLength(3);
    expect(panels.find((p) => p.dataset.active === 'true')).toHaveAttribute('aria-labelledby', tabs[2].id);

    fireEvent.keyDown(tabs[2], { key: 'ArrowRight' });
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[0]).toHaveFocus();
  });

  it('renders the studio heading as plain text with no inline glyph boxes that could overlap', async () => {
    await renderSettings();
    const heading = screen.getByRole('heading', { name: 'Global Site Settings & Landing Builder' });
    expect(heading.querySelector('em')).toBeNull();
    expect(heading.className).toContain('font-admin-sans');
  });

  it('syncs unsaved headline, announcement, section order and motion preset into the preview', async () => {
    await renderSettings();
    await waitFor(() =>
      expect(within(previewDoc().body).getByRole('heading', { name: 'Walk above the clouds' })).toBeInTheDocument(),
    );
    // Relative CMS media paths resolve against the admin origin, not about:blank.
    expect(previewDoc().head.querySelector('base')?.getAttribute('href')).toBe(document.baseURI);
    expect(previewDoc().documentElement.dataset.motion).toBe('cinematic');

    fireEvent.change(screen.getByLabelText('Hero Headline'), { target: { value: 'Chase the monsoon' } });
    await waitFor(() =>
      expect(within(previewDoc().body).getByRole('heading', { name: 'Chase the monsoon' })).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole('switch', { name: 'Toggle announcement banner visibility' }));
    fireEvent.change(screen.getByLabelText('Announcement link label'), { target: { value: 'See dates' } });
    fireEvent.change(screen.getByLabelText('Announcement link URL'), { target: { value: '/destinations' } });
    await waitFor(() => expect(within(previewDoc().body).getByText('Monsoon batches open')).toBeInTheDocument());
    expect(within(previewDoc().body).getByRole('link', { name: 'See dates' })).toHaveAttribute('href', '/destinations');

    const order = () =>
      Array.from(previewDoc().querySelectorAll('[data-testid="preview-section"]'), (n) =>
        n.textContent?.trim(),
      );
    expect(order()).toEqual(['Traveller Stories', 'FAQs']);
    fireEvent.click(screen.getByRole('button', { name: 'Move FAQs up' }));
    await waitFor(() => expect(order()).toEqual(['FAQs', 'Traveller Stories']));

    fireEvent.change(screen.getByLabelText('Animation style'), { target: { value: 'NONE' } });
    await waitFor(() => expect(previewDoc().documentElement.dataset.motion).toBe('none'));

    expect(screen.getByTestId('unsaved-indicator')).toHaveTextContent('Unsaved changes');
  });

  it('defaults to the 390×844 phone frame and toggles to desktop in one click', async () => {
    await renderSettings();
    const phone = screen.getByTitle('Hero preview, Mobile 390px') as HTMLIFrameElement;
    expect(phone.style.width).toBe('390px');
    expect(phone.style.height).toBe('844px');
    expect(screen.getByTestId('phone-frame')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Desktop/ }));
    expect(screen.getByTitle('Hero preview, Desktop').style.width).toBe('100%');
    expect(screen.queryByTestId('phone-frame')).not.toBeInTheDocument();
    // Let the new frame's load event settle.
    await act(async () => {});
  });

  it('publishes the featured brochure template and badge label with the rest of the settings', async () => {
    await renderSettings();
    const featured = screen.getByTestId('featured-brochure-settings');
    expect(within(featured).getByTestId('top-pick-badge')).toHaveTextContent("Editor's Choice");

    fireEvent.click(within(featured).getByLabelText(/Nomad Journal/));
    fireEvent.change(within(featured).getByLabelText('Top Pick badge label'), {
      target: { value: '  Signature   Edition ' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));
    });
    expect(vi.mocked(updateAdminSettings)).toHaveBeenCalledWith(
      'tok',
      expect.objectContaining({
        featuredBrochureTemplate: 'NOMAD_JOURNAL',
        featuredBrochureBadgeLabel: 'Signature Edition',
        contactEmail: 'hello@rawescape.in',
      }),
    );
    expect(screen.getByTestId('sticky-save-bar')).toContainElement(
      screen.getByRole('button', { name: 'Publish Changes' }),
    );
  });

  it('shows the live preview pane when the mobile switch selects it', async () => {
    await renderSettings();
    const pane = screen.getByRole('complementary', { name: 'Live preview pane' });
    expect(pane.className).toContain('hidden xl:flex');
    fireEvent.click(screen.getByRole('button', { name: 'Live Preview' }));
    expect(pane.className).not.toContain('hidden xl:flex');
    expect(screen.getByRole('form', { name: 'Site settings editor' }).className).toContain('hidden xl:flex');
  });
});

describe('preview primitives', () => {
  it('gives italic editorial emphasis its own box', () => {
    render(<EditorialHeading id="h" text="Upcoming Batches" />);
    const em = screen.getByRole('heading', { name: 'Upcoming Batches' }).querySelector('em')!;
    expect(em.className).toContain('inline-block');
    expect(em.className).toContain('tracking-normal');
  });

  it('mirrors the motion preset into the frame and re-syncs styles added later', async () => {
    const { rerender } = render(
      <LivePreviewFrame title="frame" width={390} height={600} motionPreset="SUBTLE">
        <p>hello</p>
      </LivePreviewFrame>,
    );
    const frame = screen.getByTitle('frame') as HTMLIFrameElement;
    await waitFor(() => expect(within(frame.contentDocument!.body).getByText('hello')).toBeInTheDocument());
    expect(frame.contentDocument!.documentElement.dataset.motion).toBe('subtle');

    const style = document.createElement('style');
    style.textContent = '.late-style { color: red; }';
    document.head.appendChild(style);
    await waitFor(() =>
      expect(frame.contentDocument!.head.innerHTML).toContain('.late-style'),
    );
    style.remove();

    rerender(
      <LivePreviewFrame title="frame" width={390} height={600} motionPreset="NONE">
        <p>hello</p>
      </LivePreviewFrame>,
    );
    expect(frame.contentDocument!.documentElement.dataset.motion).toBe('none');
  });
});
