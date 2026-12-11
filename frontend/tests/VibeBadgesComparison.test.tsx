import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminBatchesSection } from '../src/components/admin/AdminBatchesSection';
import { AdminSiteSettingsSection } from '../src/components/admin/AdminSiteSettingsSection';
import { TripBatchCard } from '../src/components/landing/TripBatchCard';
import { DestinationsPage } from '../src/pages/DestinationsPage';
import { TrekDetailPage } from '../src/pages/TrekDetailPage';
import type { AdminBatch, AdminSettingsRecord, AdminTrip } from '../src/types/admin';
import type {
  SiteSettings,
  TrekComparison,
  TripBatchCardData,
  TripDetail,
  TripSummary,
} from '../src/types/landing';
import { comparisonValue, toggleCompared } from '../src/utils/trekComparison';
import { normalizeTrekComparison } from '../src/utils/trekComparisonDraft';
import { parseVibeBadgesText } from '../src/utils/vibeBadges';

const COMPARISON: TrekComparison = {
  enabled: true,
  compareLabel: 'Compare',
  openLabel: 'Compare treks',
  maxTrips: 2,
  fields: [
    { key: 'price', label: 'Price from' },
    { key: 'max_altitude', label: 'Highest point' },
    { key: 'vibe_badges', label: 'Vibe' },
  ],
};

function summary(overrides: Partial<TripSummary>): TripSummary {
  return {
    id: 't1',
    slug: 'netravathi',
    title: 'Netravathi Trek',
    locationSummary: 'Chikmagalur',
    durationLabel: '2D/1N',
    difficulty: 'Moderate',
    shortDescription: null,
    basePriceInr: 2599,
    priceFormatted: '₹2,599',
    coverImageUrl: 'https://example.com/n.jpg',
    coverImageAlt: 'Netravathi',
    isFeatured: false,
    categories: [],
    upcomingBatchesCount: 2,
    nextBatchDate: '2026-12-19',
    region: 'Western Ghats',
    maxAltitudeM: 1520,
    vibeBadges: ['Sunrise Summit'],
    ...overrides,
  };
}

const TRIPS: TripSummary[] = [
  summary({}),
  summary({
    id: 't2',
    slug: 'kedarkantha',
    title: 'Kedarkantha Trek',
    priceFormatted: '₹4,999',
    maxAltitudeM: 3810,
    vibeBadges: ['Snow Trek', 'Himalayan Summit'],
  }),
  summary({ id: 't3', slug: 'goa', title: 'Goa Escape', maxAltitudeM: null, vibeBadges: [] }),
];

const SETTINGS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: '',
  footerSummary: '',
  whatsappUrl: null,
  socialLinks: [],
  trekComparison: COMPARISON,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('vibe badge and comparison helpers', () => {
  it('cleans badge text and enforces the API limits', () => {
    expect(parseVibeBadgesText(' Sunrise   Summit , sunrise summit,, Beginner ')).toEqual({
      ok: true,
      value: ['Sunrise Summit', 'Beginner'],
    });
    expect(parseVibeBadgesText('A, B, C, D, E')).toEqual({
      ok: false,
      error: 'Vibe badges: use at most 4 badges.',
    });
    expect(parseVibeBadgesText('x'.repeat(25)).ok).toBe(false);
  });

  it('formats each comparison row and caps the selection', () => {
    const [netravathi, kedar, goa] = TRIPS;
    expect(comparisonValue(kedar, 'price')).toBe('₹4,999');
    expect(comparisonValue(kedar, 'max_altitude')).toBe('3,810 m');
    expect(comparisonValue(goa, 'max_altitude')).toBe('—');
    expect(comparisonValue(kedar, 'vibe_badges')).toBe('Snow Trek, Himalayan Summit');
    expect(comparisonValue(netravathi, 'next_departure')).toBe('19 Dec 2026');
    expect(comparisonValue(netravathi, 'upcoming_batches')).toBe('2');

    const two = toggleCompared(toggleCompared([], netravathi, 2), kedar, 2);
    expect(toggleCompared(two, goa, 2)).toBe(two);
    expect(toggleCompared(two, netravathi, 2).map((t) => t.id)).toEqual(['t2']);
  });

  it('rejects blank labels and an empty table', () => {
    expect(normalizeTrekComparison({ ...COMPARISON, openLabel: '  ' }).error).toMatch(/cannot be blank/);
    expect(normalizeTrekComparison({ ...COMPARISON, fields: [] }).error).toMatch(/at least one row/);
    expect(
      normalizeTrekComparison({ ...COMPARISON, fields: [{ key: 'price', label: ' ' }] }).error,
    ).toBe('Comparison row 1 needs a label.');
  });
});

describe('vibe badges on cards', () => {
  it('lists the badges on a batch card', () => {
    const card: TripBatchCardData = {
      id: 'b1',
      tripSlug: 'netravathi',
      batchCode: 'Batch #38',
      title: 'Netravathi Trek',
      locationSummary: 'Chikmagalur',
      durationLabel: '2D/1N',
      priceFormatted: '₹2,599',
      seatsLeft: 4,
      seatsFilled: 16,
      totalSeats: 20,
      imageUrl: 'https://example.com/n.jpg',
      imageAlt: 'Netravathi',
      categorySlugs: [],
      vibeBadges: ['Full Moon Batch', 'Sunrise Summit'],
    };
    render(
      <MemoryRouter>
        <TripBatchCard batch={card} onReserve={vi.fn()} />
      </MemoryRouter>,
    );
    const list = screen.getByRole('list', { name: 'Netravathi Trek Batch #38 highlights' });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Full Moon Batch',
      'Sunrise Summit',
    ]);
  });
});

describe('vibe badges on the trek page', () => {
  it('shows the trip badges and each departure’s own badges', async () => {
    const trip: TripDetail = {
      ...TRIPS[1],
      description: null,
      galleryImages: [],
      itinerary: [],
      inclusions: [],
      exclusions: [],
      pickupPoints: [],
      batches: [
        {
          id: 'b9',
          tripId: 't2',
          batchCode: 'Batch #9',
          startDate: '2026-12-26',
          endDate: '2026-12-30',
          priceInr: 4999,
          priceFormatted: '₹4,999',
          totalSeats: 20,
          bookedSeats: 2,
          reservedSeats: 0,
          seatsFilled: 2,
          seatsLeft: 18,
          status: 'OPEN',
          vibeBadges: ['New Year Summit'],
        },
      ],
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/public/trips/kedarkantha')) {
        return new Response(JSON.stringify(trip), { status: 200 });
      }
      if (url.includes('/api/public/batches')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify(SETTINGS), { status: 200 });
    });
    render(
      <MotionConfig reducedMotion="always">
        <MemoryRouter initialEntries={['/destinations/kedarkantha']}>
          <Routes>
            <Route path="/destinations/:slug" element={<TrekDetailPage />} />
          </Routes>
        </MemoryRouter>
      </MotionConfig>,
    );
    const list = await screen.findByRole('list', { name: 'Kedarkantha Trek highlights' });
    expect(list).toHaveTextContent('Snow TrekHimalayan Summit');
    expect(screen.getByRole('button', { name: /Batch #9.*New Year Summit/ })).toBeInTheDocument();
  });
});

describe('trek comparison on the Destinations page', () => {
  function renderDestinations(settings: SiteSettings = SETTINGS) {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(settings), { status: 200 });
      }
      if (url.endsWith('/api/public/categories')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes('/api/public/trips')) {
        return new Response(JSON.stringify(TRIPS), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });
    render(
      <MotionConfig reducedMotion="always">
        <MemoryRouter initialEntries={['/destinations']}>
          <DestinationsPage />
        </MemoryRouter>
      </MotionConfig>,
    );
  }

  it('compares the picked treks side by side using the CMS rows', async () => {
    renderDestinations();
    const compareNetravathi = await screen.findByRole('button', { name: 'Compare Netravathi Trek' });
    expect(screen.getByRole('list', { name: 'Kedarkantha Trek highlights' })).toBeInTheDocument();

    fireEvent.click(compareNetravathi);
    expect(compareNetravathi).toHaveAttribute('aria-pressed', 'true');
    const tray = screen.getByRole('complementary', { name: 'Treks to compare' });
    expect(within(tray).getByRole('status')).toHaveTextContent('1 of 2 selected · pick one more');
    expect(within(tray).getByRole('button', { name: 'Compare treks' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Compare Kedarkantha Trek' }));
    // The CMS limit is 2, so a third trek cannot join.
    expect(screen.getByRole('button', { name: 'Compare Goa Escape' })).toBeDisabled();

    fireEvent.click(within(tray).getByRole('button', { name: 'Compare treks' }));
    const dialog = await screen.findByRole('dialog', { name: 'Compare treks' });
    const rows = within(dialog).getAllByRole('row').slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      'Price from₹2,599₹4,999',
      'Highest point1,520 m3,810 m',
      'VibeSunrise SummitSnow Trek, Himalayan Summit',
    ]);

    // Dropping below two treks closes the comparison.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove Kedarkantha Trek' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(within(tray).getByRole('status')).toHaveTextContent('1 of 2 selected');
  });

  it('hides the compare buttons when the CMS turns comparison off', async () => {
    renderDestinations({ ...SETTINGS, trekComparison: { ...COMPARISON, enabled: false } });
    await screen.findByRole('link', { name: 'Netravathi Trek' });
    expect(screen.queryByRole('button', { name: /^Compare / })).not.toBeInTheDocument();
  });
});

describe('admin vibe badges and comparison settings', () => {
  const TRIP: AdminTrip = {
    id: 'trip-1',
    slug: 'netravathi',
    title: 'Netravathi Trek',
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
    isPublished: false,
    createdAt: '2026-12-08T10:00:00Z',
    updatedAt: '2026-12-08T10:00:00Z',
  };
  const BATCH: AdminBatch = {
    id: 'batch-1',
    tripId: 'trip-1',
    batchCode: 'Batch #38',
    startDate: '2099-12-19',
    endDate: '2099-12-20',
    priceInr: 2599,
    originalPriceInr: null,
    advanceAmountInr: null,
    totalSeats: 20,
    bookedSeats: 0,
    reservedSeats: 0,
    seatsLeft: 20,
    status: 'OPEN',
    isPublished: true,
    vibeBadges: ['Full Moon Batch'],
    createdAt: '2026-12-08T10:00:00Z',
    updatedAt: '2026-12-08T10:00:00Z',
  };

  it('prefills and saves a batch’s badges', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...BATCH, ...body }), { status: 200 });
    });
    const onBatchesChange = vi.fn();
    render(
      <AdminBatchesSection
        batches={[BATCH]}
        trips={[TRIP]}
        canManageBatches
        getToken={async () => 'token'}
        onBatchesChange={onBatchesChange}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const input = screen.getByLabelText('Vibe badges');
    expect(input).toHaveValue('Full Moon Batch');
    fireEvent.change(input, { target: { value: 'Full Moon Batch, Women-Only' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onBatchesChange).toHaveBeenCalled());
    const body = JSON.parse(String(fetchSpy.mock.calls.find(([, i]) => i?.method === 'PATCH')?.[1]?.body)) as { vibeBadges: string[] };
    expect(body.vibeBadges).toEqual(['Full Moon Batch', 'Women-Only']);
  });

  it('edits comparison labels, limit and rows in site settings', async () => {
    const settings: AdminSettingsRecord = {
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
      trekComparison: COMPARISON,
      updatedAt: '2026-12-10T10:00:00Z',
    };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...settings, ...body }), { status: 200 });
    });
    const onSaved = vi.fn();
    render(
      <AdminSiteSettingsSection settings={settings} getToken={async () => 't'} onSaved={onSaved} />,
    );

    fireEvent.change(screen.getByLabelText('Card button label'), { target: { value: ' Add  to compare ' } });
    fireEvent.change(screen.getByLabelText('Treks per comparison'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move Max altitude up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Vibe badges row' }));
    fireEvent.change(screen.getByLabelText('Add a row'), { target: { value: 'region' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Row' }));
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)) as {
      trekComparison: TrekComparison;
    };
    expect(body.trekComparison).toEqual({
      ...COMPARISON,
      compareLabel: 'Add to compare',
      maxTrips: 3,
      fields: [
        { key: 'max_altitude', label: 'Highest point' },
        { key: 'price', label: 'Price from' },
        { key: 'region', label: 'Region' },
      ],
    });
  });
});
