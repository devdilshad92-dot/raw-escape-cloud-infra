import { render, screen, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PackingChecklist } from '../src/components/booking/PackingChecklist';
import { TripPackingList } from '../src/components/destinations/TripPackingList';
import { TrekDetailPage } from '../src/pages/TrekDetailPage';
import type { PackingCategory, TripDetail } from '../src/types/landing';
import { normalizePackingList, parsePackingListText } from '../src/utils/packingList';

/** What an older API payload or cached response could still contain. */
const FLAT = ['Head torch', ' Rain poncho ', ''] as unknown as PackingCategory[];

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('backward-compatible packing lists', () => {
  it('normalizes flat, mixed and malformed lists', () => {
    expect(normalizePackingList(FLAT)).toEqual([
      { category: 'Essentials', items: ['Head torch', 'Rain poncho'] },
    ]);
    expect(
      normalizePackingList([
        'Cap',
        { category: 'Essentials', items: ['Water bottle'] },
        { category: 'Documents', items: ['ID', 42] },
        { category: ' ', items: ['x'] },
        { category: 'Empty', items: [] },
        null,
      ]),
    ).toEqual([
      { category: 'Essentials', items: ['Cap', 'Water bottle'] },
      { category: 'Documents', items: ['ID'] },
    ]);
    expect(normalizePackingList(undefined)).toEqual([]);
    expect(normalizePackingList({ category: 'x' })).toEqual([]);
  });

  it('parses admin text without headings into Essentials', () => {
    expect(parsePackingListText('Torch\nWater bottle\n# Documents\nID')).toEqual({
      ok: true,
      value: [
        { category: 'Essentials', items: ['Torch', 'Water bottle'] },
        { category: 'Documents', items: ['ID'] },
      ],
    });
  });

  it('merges a loose line above "# Essentials" into that group', () => {
    expect(
      parsePackingListText('Sunscreen\n# Essentials\nHead torch\nWater bottle\n# Clothing\nFleece'),
    ).toEqual({
      ok: true,
      value: [
        { category: 'Essentials', items: ['Sunscreen', 'Head torch', 'Water bottle'] },
        { category: 'Clothing', items: ['Fleece'] },
      ],
    });
  });

  it('merges repeated headings, ignoring case', () => {
    expect(parsePackingListText('# Clothing\nFleece\n# Docs\nID\n# clothing\nGloves')).toEqual({
      ok: true,
      value: [
        { category: 'Clothing', items: ['Fleece', 'Gloves'] },
        { category: 'Docs', items: ['ID'] },
      ],
    });
  });

  it('merges stored groups that repeat a category', () => {
    expect(
      normalizePackingList([
        { category: 'Essentials', items: ['Sunscreen'] },
        { category: 'Essentials', items: ['Head torch', 'Water bottle'] },
      ]),
    ).toEqual([{ category: 'Essentials', items: ['Sunscreen', 'Head torch', 'Water bottle'] }]);
  });

  it('renders a flat list as a checklist under Essentials', () => {
    render(<PackingChecklist bookingReference="RE-FLAT1" groups={FLAT} />);
    expect(screen.getByText('Essentials')).toBeInTheDocument();
    expect(screen.getByLabelText('Rain poncho')).toBeInTheDocument();
    expect(screen.getByTestId('packing-progress')).toHaveTextContent('0 of 2 packed');
  });
});

describe('<TripPackingList>', () => {
  it('shows one card per category with item counts', () => {
    render(
      <TripPackingList
        groups={[
          { category: 'Clothing', items: ['Fleece jacket', 'Rain poncho'] },
          { category: 'Documents', items: ['Government ID'] },
        ]}
      />,
    );
    const groups = screen.getAllByTestId('trip-packing-group');
    expect(groups).toHaveLength(2);
    const clothing = screen.getByRole('group', { name: /Clothing/ });
    expect(within(clothing).getAllByRole('listitem')).toHaveLength(2);
    expect(within(clothing).getByText('(2)')).toBeInTheDocument();
  });

  it('renders nothing for an empty list', () => {
    const { container } = render(<TripPackingList groups={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('appears on the trek page, including for flat lists', async () => {
    const trip: Partial<TripDetail> = {
      id: 'trip-1',
      slug: 'netravathi-peak',
      title: 'Netravathi Peak Trek',
      locationSummary: 'Chikmagalur',
      durationLabel: '2D/1N',
      difficulty: 'Moderate',
      description: null,
      basePriceInr: 2599,
      priceFormatted: '₹2,599',
      coverImageUrl: 'https://example.com/c.jpg',
      coverImageAlt: 'Cover',
      isFeatured: false,
      categories: [],
      upcomingBatchesCount: 0,
      galleryImages: [],
      itinerary: [],
      inclusions: [],
      exclusions: [],
      pickupPoints: [],
      packingList: FLAT,
      batches: [],
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify(trip), { status: 200 });
      }
      if (url.endsWith('/api/public/settings')) {
        return new Response(
          JSON.stringify({ siteTitle: 'Raw Escape', tagline: '', footerSummary: '', socialLinks: [] }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });
    render(
      <MotionConfig reducedMotion="user">
        <MemoryRouter initialEntries={['/destinations/netravathi-peak']}>
          <Routes>
            <Route path="/destinations/:slug" element={<TrekDetailPage />} />
          </Routes>
        </MemoryRouter>
      </MotionConfig>,
    );
    const section = await screen.findByRole('region', { name: 'What to Pack' });
    expect(within(section).getByRole('group', { name: /Essentials/ })).toHaveTextContent(
      'Head torch',
    );
  });
});
