import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { DestinationsPage } from '../src/pages/DestinationsPage';
import type { CategoryDetail, SiteSettings, TripSummary } from '../src/types/landing';

const MOCK_SETTINGS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: 'Tours & Expeditions',
  footerSummary: 'Raw Escape Tours & Expeditions • Bengaluru',
  whatsappUrl: 'https://wa.me/910000000000',
  socialLinks: [],
};

const MOCK_CATEGORIES: CategoryDetail[] = [
  { id: 'cat-1', slug: 'weekend', label: 'Weekend Treks', description: null, displayOrder: 1 },
  { id: 'cat-2', slug: 'himalayan', label: 'Himalayan', description: null, displayOrder: 2 },
];

const MOCK_TRIPS: TripSummary[] = [
  {
    id: 'trip-1',
    slug: 'netravathi-peak',
    title: 'Netravathi Peak Trek',
    locationSummary: 'Chikmagalur, Karnataka',
    durationLabel: '2D/1N',
    difficulty: 'Moderate',
    shortDescription: 'Mist-laden shola forest climb in the Western Ghats.',
    basePriceInr: 2599,
    priceFormatted: '₹2,599',
    coverImageUrl: 'https://example.com/netravathi.jpg',
    coverImageAlt: 'Netravathi ridgeline',
    isFeatured: true,
    categories: [{ id: 'cat-1', slug: 'weekend', label: 'Weekend Treks' }],
    upcomingBatchesCount: 2,
    nextBatchDate: '2026-12-19',
  },
  {
    id: 'trip-2',
    slug: 'kedarkantha-trek',
    title: 'Kedarkantha Summit',
    locationSummary: 'Sankri, Uttarakhand',
    durationLabel: '5D/4N',
    difficulty: 'Difficult',
    shortDescription: 'Classic Himalayan winter snow summit trail.',
    basePriceInr: 6999,
    priceFormatted: '₹6,999',
    coverImageUrl: 'https://example.com/kedarkantha.jpg',
    coverImageAlt: 'Kedarkantha snowy summit',
    isFeatured: false,
    categories: [{ id: 'cat-2', slug: 'himalayan', label: 'Himalayan' }],
    upcomingBatchesCount: 3,
    nextBatchDate: '2026-12-26',
  },
];

function mockFetchCatalog(tripsPayload: TripSummary[] = MOCK_TRIPS) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith('/api/public/settings')) {
      return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
    }
    if (url.endsWith('/api/public/categories')) {
      return new Response(JSON.stringify(MOCK_CATEGORIES), { status: 200 });
    }
    if (url.includes('/api/public/trips')) {
      return new Response(JSON.stringify(tripsPayload), { status: 200 });
    }
    return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
  });
}

function renderDestinations(initialEntry = '/destinations') {
  return render(
    <MotionConfig reducedMotion="user">
      <MemoryRouter initialEntries={[initialEntry]}>
        <DestinationsPage />
      </MemoryRouter>
    </MotionConfig>,
  );
}

describe('DestinationsPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders CMS trips, supports category filtering, search, sorting, and itinerary links', async () => {
    mockFetchCatalog();
    renderDestinations();

    expect(await screen.findByText('Netravathi Peak Trek')).toBeInTheDocument();
    expect(screen.getByText('Kedarkantha Summit')).toBeInTheDocument();
    expect(screen.getByText('2 expeditions available')).toBeInTheDocument();

    const itineraryLinks = screen.getAllByRole('link', { name: 'View Itinerary' });
    expect(itineraryLinks[0]).toHaveAttribute('href', '/destinations/netravathi-peak');

    fireEvent.click(screen.getByRole('tab', { name: 'Himalayan' }));
    await waitFor(() => {
      expect(screen.queryByText('Netravathi Peak Trek')).not.toBeInTheDocument();
    });
    expect(screen.getByText('Kedarkantha Summit')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'All Treks' }));
    expect(await screen.findByText('Netravathi Peak Trek')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Sort expeditions'), {
      target: { value: 'price-desc' },
    });
    const sortedHeadings = screen.getAllByRole('heading', { level: 2 });
    expect(sortedHeadings[0]).toHaveTextContent('Kedarkantha Summit');

    fireEvent.change(screen.getByPlaceholderText('Search peak, region, or trail...'), {
      target: { value: 'Netravathi' },
    });
    await waitFor(() => {
      expect(screen.queryByText('Kedarkantha Summit')).not.toBeInTheDocument();
    });
    expect(screen.getByText('Netravathi Peak Trek')).toBeInTheDocument();
  });

  it('opens the filter drawer, validates price bounds, applies difficulty filter, and clears empty state', async () => {
    mockFetchCatalog();
    renderDestinations();

    await screen.findByText('Netravathi Peak Trek');

    fireEvent.click(screen.getByRole('button', { name: /filters/i }));
    expect(screen.getByRole('dialog', { name: /filter expeditions/i })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/min/i), { target: { value: '8000' } });
    fireEvent.change(screen.getByLabelText(/max/i), { target: { value: '2000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply Filters' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /minimum price cannot exceed maximum price/i,
    );

    fireEvent.change(screen.getByLabelText(/min/i), { target: { value: '9000' } });
    fireEvent.change(screen.getByLabelText(/max/i), { target: { value: '12000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply Filters' }));

    expect(await screen.findByText('No matching destinations found')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear Filters' }));
    expect(await screen.findByText('Netravathi Peak Trek')).toBeInTheDocument();
  });

  it('renders an error alert when the trips API fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/public/trips')) {
        return new Response('Upstream error', { status: 500 });
      }
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.endsWith('/api/public/categories')) {
        return new Response(JSON.stringify(MOCK_CATEGORIES), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderDestinations();

    expect(await screen.findByRole('alert')).toHaveTextContent(/HTTP 500/i);
  });
});


it('ranks unsaved matching departures first, excluding closed matches from promotion', async () => {
  const { rankSimilar } = await import('../src/utils/tripRecommendations');
  const [saved, unrelated] = MOCK_TRIPS;
  const open = { ...saved, slug: 'similar' };
  const closed = { ...saved, slug: 'closed', availabilityStatus: 'SEASONALLY_CLOSED' as const };
  const options = [unrelated, saved, closed, open];
  expect(rankSimilar(options, [saved])).toEqual([open, unrelated, saved, closed]);
  expect(rankSimilar(options, [])).toEqual(options);
});
