import { fireEvent, render, screen, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TrekActionBar } from '../src/components/destinations/TrekActionBar';
import { TrekDetailPage } from '../src/pages/TrekDetailPage';
import type { BatchAvailability, SiteSettings, TripDetail } from '../src/types/landing';

const SETTINGS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: 'Tours & Expeditions',
  footerSummary: 'Raw Escape',
  whatsappUrl: 'https://wa.me/910000000000',
  socialLinks: [],
};

function batch(overrides: Partial<BatchAvailability>): BatchAvailability {
  return {
    id: 'batch-open',
    tripId: 'trip-1',
    batchCode: 'Batch #38',
    startDate: '2026-12-19',
    endDate: '2026-12-20',
    priceInr: 2799,
    priceFormatted: '₹2,799',
    totalSeats: 20,
    bookedSeats: 16,
    reservedSeats: 0,
    seatsFilled: 16,
    seatsLeft: 4,
    status: 'OPEN',
    ...overrides,
  };
}

const TRIP: TripDetail = {
  id: 'trip-1',
  slug: 'netravathi-peak',
  title: 'Netravathi Peak Trek',
  locationSummary: 'Chikmagalur',
  durationLabel: '2D/1N',
  difficulty: 'Moderate',
  shortDescription: null,
  description: null,
  nextBatchDate: '2026-12-19',
  basePriceInr: 2599,
  priceFormatted: '₹2,599',
  coverImageUrl: 'https://example.com/c.jpg',
  coverImageAlt: 'Cover',
  isFeatured: false,
  categories: [],
  upcomingBatchesCount: 2,
  galleryImages: [],
  itinerary: [],
  inclusions: [],
  exclusions: [],
  pickupPoints: [],
  batches: [
    batch({}),
    batch({
      id: 'batch-full',
      batchCode: 'Batch #39',
      startDate: '2027-01-09',
      endDate: '2027-01-10',
      priceInr: 2999,
      priceFormatted: '₹2,999',
      seatsLeft: 0,
      seatsFilled: 20,
      status: 'FULL',
    }),
  ],
};

function renderBar(props: Partial<Parameters<typeof TrekActionBar>[0]> = {}) {
  return render(
    <MemoryRouter>
      <TrekActionBar
        contextLabel="Batch #38 · 4 seats left"
        price="₹2,799"
        action={{ kind: 'book', href: '/book/batch-open' }}
        whatsappHref="https://wa.me/910000000000?text=Hi"
        {...props}
      />
    </MemoryRouter>,
  );
}

function renderTrek(trip: TripDetail = TRIP) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith('/api/public/settings')) {
      return new Response(JSON.stringify(SETTINGS), { status: 200 });
    }
    if (url.includes('/api/public/trips/netravathi-peak')) {
      return new Response(JSON.stringify(trip), { status: 200 });
    }
    return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
  });
  return render(
    <MotionConfig reducedMotion="user">
      <MemoryRouter initialEntries={['/destinations/netravathi-peak']}>
        <Routes>
          <Route path="/destinations/:slug" element={<TrekDetailPage />} />
        </Routes>
      </MemoryRouter>
    </MotionConfig>,
  );
}

function decodedText(href: string | null): string {
  return new URL(href ?? '').searchParams.get('text') ?? '';
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('<TrekActionBar>', () => {
  it('shows the per-seat price, Book Now and WhatsApp', () => {
    renderBar({ originalPrice: '₹3,199' });
    const bar = screen.getByRole('region', { name: 'Price and booking actions' });
    expect(within(bar).getByTestId('trek-action-price')).toHaveTextContent('₹2,799');
    expect(within(bar).getByTestId('trek-action-price')).toHaveTextContent('/ seat');
    expect(bar.querySelector('s')).toHaveTextContent('₹3,199');
    expect(within(bar).getByRole('link', { name: 'Book Now' })).toHaveAttribute(
      'href',
      '/book/batch-open',
    );
    const whatsapp = within(bar).getByRole('link', { name: 'WhatsApp us about this trip' });
    expect(whatsapp).toHaveAttribute('target', '_blank');
    expect(whatsapp).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('switches the main action for sold-out and missing departures', () => {
    const { unmount } = renderBar({ action: { kind: 'waitlist' } });
    expect(screen.getByRole('link', { name: 'Join Waitlist' })).toHaveAttribute(
      'href',
      '#batch-waitlist',
    );
    unmount();
    renderBar({ action: { kind: 'browse' }, whatsappHref: null });
    expect(screen.getByRole('link', { name: 'Browse Treks' })).toHaveAttribute(
      'href',
      '/destinations',
    );
    expect(screen.queryByRole('link', { name: /WhatsApp/ })).not.toBeInTheDocument();
  });

  it('is sticky with safe-area padding, never fixed over the page', () => {
    renderBar();
    const bar = screen.getByTestId('trek-action-bar');
    expect(bar).toHaveClass('sticky', 'bottom-0', 'pb-[env(safe-area-inset-bottom)]');
    expect(bar).not.toHaveClass('fixed');
    // Buttons keep a 48px touch target.
    expect(screen.getByRole('link', { name: 'Book Now' })).toHaveClass('min-h-[48px]');
    expect(screen.getByRole('link', { name: 'WhatsApp us about this trip' })).toHaveClass(
      'min-h-[48px]',
      'min-w-[48px]',
    );
  });
});

describe('action bar on the trek page', () => {
  it('sits at the end of <main>, before the footer, and the float is kept clear of it', async () => {
    renderTrek();
    const bar = await screen.findByTestId('trek-action-bar');
    const main = screen.getByRole('main');
    expect(main).toContainElement(bar);
    expect(main.lastElementChild).toBe(bar);
    const footer = screen.getByRole('contentinfo');
    expect(main.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // On phones the bar carries WhatsApp; the float is hidden there and lifted above the bar.
    // The wrapper around the link carries the position and visibility.
    expect(screen.getByRole('link', { name: 'Chat on WhatsApp' }).parentElement).toHaveClass(
      'hidden',
      'md:inline-flex',
      'md:bottom-28',
    );
  });

  it('follows the selected batch for price, action and WhatsApp context', async () => {
    renderTrek();
    const bar = await screen.findByTestId('trek-action-bar');
    expect(within(bar).getByTestId('trek-action-price')).toHaveTextContent('₹2,799');
    expect(within(bar).getByTestId('trek-action-context')).toHaveTextContent(
      'Batch #38 · 4 seats left',
    );
    const whatsapp = () => within(bar).getByRole('link', { name: 'WhatsApp us about this trip' });
    expect(decodedText(whatsapp().getAttribute('href'))).toContain('(Batch #38)');

    fireEvent.click(screen.getByRole('button', { name: 'More travellers' }));
    expect(decodedText(whatsapp().getAttribute('href'))).toContain('We are 2 travellers');

    fireEvent.click(screen.getByRole('button', { name: /batch #39/i }));
    expect(within(bar).getByTestId('trek-action-price')).toHaveTextContent('₹2,999');
    expect(within(bar).getByTestId('trek-action-context')).toHaveTextContent('Batch full');
    expect(within(bar).getByRole('link', { name: 'Join Waitlist' })).toBeInTheDocument();
    expect(decodedText(whatsapp().getAttribute('href'))).toContain('(Batch #39)');
  });

  it('shows the package price and name when the trip has packages', async () => {
    renderTrek({
      ...TRIP,
      packages: [
        { id: 'kochi', name: 'From Kochi', priceInr: 3000 },
        { id: 'blr', name: 'From Bengaluru', priceInr: 4000, originalPriceInr: 4500 },
      ],
    });
    const bar = await screen.findByTestId('trek-action-bar');
    expect(within(bar).getByTestId('trek-action-price')).toHaveTextContent('₹3,000');
    expect(within(bar).getByTestId('trek-action-context')).toHaveTextContent(
      'From Kochi · Batch #38',
    );

    fireEvent.click(screen.getByRole('radio', { name: /From Bengaluru/ }));
    expect(within(bar).getByTestId('trek-action-price')).toHaveTextContent('₹4,000');
    expect(bar.querySelector('s')).toHaveTextContent('₹4,500');
    expect(within(bar).getByRole('link', { name: 'Book Now' })).toHaveAttribute(
      'href',
      '/book/batch-open?package=blr',
    );
    expect(
      decodedText(
        within(bar).getByRole('link', { name: 'WhatsApp us about this trip' }).getAttribute('href'),
      ),
    ).toContain('with the From Bengaluru package');
  });

  it('offers browsing when no departures are open', async () => {
    renderTrek({ ...TRIP, batches: [], upcomingBatchesCount: 0 });
    const bar = await screen.findByTestId('trek-action-bar');
    expect(within(bar).getByTestId('trek-action-price')).toHaveTextContent('₹2,599');
    expect(within(bar).getByTestId('trek-action-context')).toHaveTextContent('No open dates');
    expect(within(bar).getByRole('link', { name: 'Browse Treks' })).toBeInTheDocument();
  });
});
