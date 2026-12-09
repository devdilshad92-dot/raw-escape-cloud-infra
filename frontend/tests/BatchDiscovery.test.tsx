import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminSiteSettingsSection } from '../src/components/admin/AdminSiteSettingsSection';
import { HeroSection } from '../src/components/landing/HeroSection';
import { UpcomingBatchesSection } from '../src/components/landing/UpcomingBatchesSection';
import type { AdminSettingsRecord } from '../src/types/admin';
import type { BatchDiscovery, TripBatchCardData } from '../src/types/landing';
import { applyBatchFilters, monthOptions, valueOptions } from '../src/utils/batchFilters';

const DISCOVERY: BatchDiscovery = {
  showMonthFilter: true,
  showRegionFilter: true,
  showDifficultyFilter: true,
  showCategoryPills: true,
  showFreshnessBadge: true,
  monthFilterLabel: 'When',
  regionFilterLabel: 'Where',
  difficultyFilterLabel: 'Effort',
  anyOptionLabel: 'All',
  freshnessLabel: 'Dates refreshed',
  datePillLimit: 2,
  primaryCtaLabel: 'See Dates',
  whatsappCtaEnabled: true,
  whatsappCtaLabel: 'Ask Us',
};

function card(overrides: Partial<TripBatchCardData>): TripBatchCardData {
  return {
    id: 'b1',
    tripSlug: 'peak',
    batchCode: 'Batch #1',
    title: 'Peak Trek',
    locationSummary: 'Chikmagalur',
    durationLabel: '2D/1N',
    priceFormatted: '₹2,599',
    seatsLeft: 5,
    seatsFilled: 15,
    totalSeats: 20,
    imageUrl: 'https://example.com/p.jpg',
    imageAlt: 'Peak',
    categorySlugs: [],
    startDate: '2026-12-14',
    endDate: '2026-12-15',
    difficulty: 'Moderate',
    region: 'Western Ghats',
    datePills: [],
    ...overrides,
  };
}

const PEAK_PILLS = [
  { id: 'b1', startDate: '2026-12-14', endDate: '2026-12-15', seatsLeft: 5 },
  { id: 'b2', startDate: '2027-01-04', endDate: '2027-01-05', seatsLeft: 0 },
  { id: 'b3', startDate: '2027-01-18', endDate: '2027-01-19', seatsLeft: 9 },
];

const BATCHES: TripBatchCardData[] = [
  card({ datePills: PEAK_PILLS }),
  card({
    id: 'b2',
    batchCode: 'Batch #2',
    startDate: '2027-01-04',
    endDate: '2027-01-05',
    seatsLeft: 0,
    datePills: PEAK_PILLS,
  }),
  card({
    id: 'k1',
    tripSlug: 'kedar',
    title: 'Kedar Trek',
    batchCode: 'Batch #9',
    startDate: '2027-01-10',
    endDate: '2027-01-14',
    difficulty: 'Hard',
    region: 'Himalayas',
  }),
];

function renderSection(discovery: BatchDiscovery | null = DISCOVERY) {
  return render(
    <MotionConfig reducedMotion="always">
      <MemoryRouter>
        <UpcomingBatchesSection
          batches={BATCHES}
          isLoading={false}
          error={null}
          onRetry={vi.fn()}
          onReserve={vi.fn()}
          discovery={discovery}
          batchesUpdatedAt="2026-12-09T08:30:00Z"
          whatsappUrl="https://wa.me/910000000000"
          siteTitle="Raw Escape"
        />
      </MemoryRouter>
    </MotionConfig>,
  );
}

const cardTitles = () =>
  screen.getAllByRole('article').map((el) => within(el).getByRole('heading').textContent);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('batch filter helpers', () => {
  it('builds month, region and difficulty options from the batches', () => {
    expect(monthOptions(BATCHES)).toEqual([
      { value: '2026-12', label: 'Dec 2026' },
      { value: '2027-01', label: 'Jan 2027' },
    ]);
    expect(valueOptions(BATCHES, 'region').map((o) => o.value)).toEqual([
      'Himalayas',
      'Western Ghats',
    ]);
    expect(
      applyBatchFilters(BATCHES, { month: '2027-01', region: '', difficulty: 'Hard' }).map(
        (b) => b.id,
      ),
    ).toEqual(['k1']);
  });
});

describe('<UpcomingBatchesSection> CMS controls', () => {
  it('filters cards by the CMS-labelled month, region and difficulty filters', async () => {
    renderSection();
    expect(cardTitles()).toEqual(['Peak Trek', 'Peak Trek', 'Kedar Trek']);

    fireEvent.change(screen.getByLabelText('When'), { target: { value: '2027-01' } });
    // Cards animate out, so wait for the exiting ones to leave.
    await waitFor(() => expect(cardTitles()).toEqual(['Peak Trek', 'Kedar Trek']));
    fireEvent.change(screen.getByLabelText('Where'), { target: { value: 'Himalayas' } });
    await waitFor(() => expect(cardTitles()).toEqual(['Kedar Trek']));
    fireEvent.change(screen.getByLabelText('Effort'), { target: { value: 'Moderate' } });
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    expect(await screen.findByText('No batches match this filter right now.')).toBeInTheDocument();

    expect(
      within(screen.getByLabelText('When')).getByRole('option', { name: 'All' }),
    ).toBeInTheDocument();
  });

  it('shows the freshness badge, date pills and both card buttons from the CMS', () => {
    renderSection();
    expect(screen.getByTestId('batches-freshness')).toHaveTextContent('Dates refreshed 9 Dec');

    const first = screen.getAllByRole('article')[0];
    const pills = within(within(first).getByRole('list', { name: 'Peak Trek departures' }))
      .getAllByRole('link');
    // The CMS limit of 2 applies; the card's own departure is marked current.
    expect(pills.map((p) => p.textContent)).toEqual(['14 Dec', '4 Jan']);
    expect(pills[0]).toHaveAttribute('href', '/destinations/peak?batch=b1');
    expect(pills[0]).toHaveAttribute('aria-current', 'true');
    expect(pills[1]).toHaveAccessibleName('Peak Trek, departs 4 Jan, full');

    expect(within(first).getByRole('button', { name: 'See Dates' })).toBeEnabled();
    const ask = within(first).getByRole('link', { name: 'Ask Us' });
    expect(new URL(ask.getAttribute('href') ?? '').searchParams.get('text')).toContain(
      'Peak Trek for the 14 Dec – 15 Dec departure (Batch #1)',
    );
  });

  it('hides switched-off filters, badge, pills and WhatsApp button', () => {
    renderSection({
      ...DISCOVERY,
      showMonthFilter: false,
      showFreshnessBadge: false,
      datePillLimit: 0,
      whatsappCtaEnabled: false,
    });
    expect(screen.queryByLabelText('When')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Where')).toBeInTheDocument();
    expect(screen.queryByTestId('batches-freshness')).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Peak Trek departures' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Ask Us' })).not.toBeInTheDocument();
  });

  it('keeps the original card when the API sends no controls', () => {
    renderSection(null);
    expect(screen.queryByRole('group', { name: 'Filter upcoming batches' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Reserve Seat' }).length).toBeGreaterThan(0);
  });
});

describe('<HeroSection> category pills toggle', () => {
  it('hides the category pills when the CMS turns them off', () => {
    const props = {
      hero: null,
      categories: [{ id: 'c1', slug: 'weekend', label: 'Weekend Treks' }],
      activeCategory: 'all',
      isLoading: false,
      onSelectCategory: vi.fn(),
    };
    const { rerender } = render(<HeroSection {...props} />);
    expect(screen.getByRole('group', { name: 'Filter expeditions' })).toBeInTheDocument();
    rerender(<HeroSection {...props} showCategoryPills={false} />);
    expect(screen.queryByRole('group', { name: 'Filter expeditions' })).not.toBeInTheDocument();
  });
});

describe('admin batch discovery editor', () => {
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
    batchDiscovery: DISCOVERY,
    updatedAt: '2026-12-10T10:00:00Z',
  };

  it('saves toggles, the pill limit and trimmed labels, and blocks blank labels', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...SETTINGS, ...body }), { status: 200 });
    });
    const onSaved = vi.fn();
    render(
      <AdminSiteSettingsSection settings={SETTINGS} getToken={async () => 't'} onSaved={onSaved} />,
    );

    fireEvent.change(screen.getByLabelText('Card main button label'), { target: { value: ' ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Card main button label cannot be blank.',
    );
    expect(fetchSpy).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Card main button label'), {
      target: { value: '  View  Dates ' },
    });
    fireEvent.click(screen.getByLabelText('Region filter (uses each trip’s Region)'));
    fireEvent.change(screen.getByLabelText('Date pills per card (0 hides them)'), {
      target: { value: '7' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)) as {
      batchDiscovery: BatchDiscovery;
    };
    expect(body.batchDiscovery).toEqual({
      ...DISCOVERY,
      primaryCtaLabel: 'View Dates',
      showRegionFilter: false,
      datePillLimit: 3,
    });
  });
});
