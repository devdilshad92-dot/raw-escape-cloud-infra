import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecommendedTreks } from '../src/components/destinations/RecommendedTreks';
import { recordRecentlyViewedTrip } from '../src/hooks/useRecentlyViewed';
import type { TripSummary } from '../src/types/landing';

const trek = (slug: string, extra: Partial<TripSummary> = {}): TripSummary => ({
  id: slug,
  slug,
  title: `Trek ${slug}`,
  locationSummary: 'Kerala',
  durationLabel: '2D/1N',
  difficulty: 'Easy',
  shortDescription: null,
  basePriceInr: 3000,
  priceFormatted: '₹3,000',
  coverImageUrl: 'https://example.com/a.jpg',
  coverImageAlt: slug,
  isFeatured: false,
  categories: [],
  upcomingBatchesCount: 1,
  nextBatchDate: '2027-03-01',
  ...extra,
});
const TREKS = [
  trek('here', { region: 'Ghats' }),
  trek('ghats-late', { region: 'Ghats', nextBatchDate: '2027-05-01' }),
  trek('ghats-soon', { region: 'Ghats', nextBatchDate: '2027-02-01' }),
  trek('snow-seen', { vibeBadges: ['Snow', 'Summit'] }),
  trek('snow-new', { vibeBadges: ['Snow', 'Summit'], nextBatchDate: '2027-09-01' }),
  trek('no-dates', { region: 'Ghats', upcomingBatchesCount: 0 }),
  trek('closed', { region: 'Ghats', availabilityStatus: 'SEASONALLY_CLOSED' }),
];

const show = () =>
  render(
    <MemoryRouter>
      <RecommendedTreks currentSlug="here" />
    </MemoryRouter>,
  );
const titles = () =>
  within(screen.getByRole('list')).getAllByRole('listitem').map((li) => li.textContent?.match(/Trek ([\w-]+?)Kerala/)?.[1]);

describe('RecommendedTreks', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response(JSON.stringify(TREKS), { status: 200 }),
    );
  });
  afterEach(() => vi.restoreAllMocks());

  it('offers a first-time visitor treks close to this one, soonest first', async () => {
    show();
    expect(await screen.findByRole('heading', { name: 'More treks to look at' })).toBeInTheDocument();
    expect(titles()).toEqual(['ghats-soon', 'ghats-late', 'snow-seen']);
  });

  it('uses treks viewed on this device and puts new ones first', async () => {
    recordRecentlyViewedTrip('snow-seen');
    show();
    expect(await screen.findByRole('heading', { name: 'Picked for you' })).toBeInTheDocument();
    expect(titles()).toEqual(['snow-new', 'ghats-soon', 'ghats-late']);
  });

  it('stays hidden when the catalogue cannot be loaded', async () => {
    vi.mocked(globalThis.fetch).mockRejectedValue(new TypeError('offline'));
    show();
    await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });
});
