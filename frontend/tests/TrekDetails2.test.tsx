import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TrekGallery } from '../src/components/destinations/TrekGallery';
import { LG_UP } from '../src/hooks/useMediaQuery';
import { TrekDetailPage } from '../src/pages/TrekDetailPage';
import type { PriceQuoteInput } from '../src/types/booking';
import type { BatchAvailability, SiteSettings, TripDetail } from '../src/types/landing';
import { buildTrekFacts } from '../src/utils/trekFacts';
import { departureMonths, formatWeekdayRange } from '../src/utils/tripDates';

function batch(id: string, startDate: string, seatsLeft = 10): BatchAvailability {
  return {
    id,
    tripId: 'trip-1',
    batchCode: `Batch ${id}`,
    startDate,
    endDate: startDate,
    priceInr: 4999,
    priceFormatted: '₹4,999',
    totalSeats: 20,
    bookedSeats: 0,
    reservedSeats: 0,
    seatsFilled: 20 - seatsLeft,
    seatsLeft,
    status: 'OPEN',
  };
}

const TRIP = {
  id: 'trip-1',
  slug: 'kedarkantha',
  title: 'Kedarkantha Trek',
  locationSummary: 'Sankri',
  durationLabel: '3D/2N',
  difficulty: 'Moderate',
  shortDescription: 'Winter summit.',
  description: null,
  basePriceInr: 4999,
  priceFormatted: '₹4,999',
  maxAltitudeM: 3810,
  coverImageUrl: 'https://example.com/k.jpg',
  coverImageAlt: 'Kedarkantha',
  isFeatured: false,
  categories: [],
  upcomingBatchesCount: 2,
  nextBatchDate: null,
  galleryImages: [],
  itinerary: [
    {
      day: 1,
      title: 'Beach start',
      description: 'Meet by the sea.',
      altitudeFt: 0,
      distanceKm: 2.5,
      stay: 'Homestay',
      meals: ['Dinner'],
    },
    {
      day: 2,
      title: 'Summit',
      description: 'Climb to the top.',
      altitudeFt: 12500,
      distanceKm: 9,
      stay: 'Tents',
      meals: ['Breakfast', 'Lunch', 'Dinner'],
    },
    { day: 3, title: 'Return', description: 'Drive back.' },
  ],
  inclusions: ['Trek leader'],
  exclusions: [],
  pickupPoints: [{ name: 'Dehradun', time: '6 AM' }],
  cancellationPolicy: 'Full refund 15 days before.',
  packages: [
    { id: 'dehradun', name: 'From Dehradun', priceInr: 5999, originalPriceInr: 6999 },
    { id: 'sankri', name: 'From Sankri', priceInr: 4999 },
  ],
  gearItems: [{ id: 'poles', name: 'Poles', rentPriceInr: 150, buyPriceInr: null }],
  batches: [batch('b1', '2027-01-10'), batch('b2', '2027-02-14', 3)],
} as TripDetail;

const SETTINGS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: '',
  footerSummary: '',
  whatsappUrl: 'https://wa.me/910000000000',
  socialLinks: [],
};

/** jsdom has no layout, so tests choose the desktop or phone layout through matchMedia. */
function setDesktop(isDesktop: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query === LG_UP ? isDesktop : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
}

function renderTrek({ path = '/destinations/kedarkantha', trip = TRIP, quoteOk = true } = {}) {
  const state = { trip, tripRequests: 0, quotes: [] as PriceQuoteInput[] };
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes('/pricing/quote')) {
      const body = JSON.parse(String(init?.body)) as PriceQuoteInput;
      state.quotes.push(body);
      if (!quoteOk) return new Response('{}', { status: 500 });
      // Deliberately not price × seats, so a locally computed total would be caught.
      return new Response(
        JSON.stringify({
          batchId: body.batchId,
          seatCount: body.seatCount,
          unitPriceInr: 4999,
          subtotalInr: 4999 * body.seatCount,
          groupDiscountPercent: 10,
          groupDiscountInr: 111,
          totalInr: 8888,
          totalFormatted: '₹8,888',
          advanceTotalInr: 2000,
          balanceAfterAdvanceInr: 6888,
        }),
        { status: 200 },
      );
    }
    if (url.endsWith('/api/public/trips/kedarkantha')) {
      state.tripRequests += 1;
      return new Response(JSON.stringify(state.trip), { status: 200 });
    }
    if (url.includes('/faqs') || url.includes('/questions')) return new Response('[]', { status: 200 });
    return new Response(JSON.stringify(SETTINGS), { status: 200 });
  });
  render(
    <MotionConfig reducedMotion="always">
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/destinations/:slug" element={<TrekDetailPage />} />
        </Routes>
      </MemoryRouter>
    </MotionConfig>,
  );
  return state;
}

/** The departure card, not the action bar button that also names the batch. */
const departureCard = (code: string) =>
  within(screen.getByRole('region', { name: /Upcoming Batches/ })).queryByRole('button', {
    name: new RegExp(code),
  });

const trekTitle = () => screen.findByRole('heading', { level: 1, name: 'Kedarkantha Trek' });

beforeEach(() => setDesktop(false));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'share');
});

describe('trek facts and dates', () => {
  it('builds facts from recorded data only', () => {
    const facts = buildTrekFacts(TRIP, '₹4,999');
    expect(Object.fromEntries(facts.map((fact) => [fact.key, fact.value]))).toEqual({
      duration: '3D/2N',
      difficulty: 'Moderate',
      altitude: '3,810 m',
      distance: '11.5 km',
      price: '₹4,999',
      meals: '4 included',
      stay: 'Homestay, Tents',
      group: 'Up to 20',
      pickup: 'Dehradun',
      region: 'Sankri',
    });
    const minimal = { ...TRIP, maxAltitudeM: null, itinerary: [], batches: [], pickupPoints: [] };
    expect(buildTrekFacts(minimal, '₹4,999').map((fact) => fact.key)).toEqual([
      'duration',
      'difficulty',
      'price',
      'region',
    ]);
  });

  it('lists departure months in order and weekday ranges', () => {
    expect(departureMonths(['2027-02-14', '2027-01-10', '2027-02-20']).map((m) => m.key)).toEqual([
      '2027-01',
      '2027-02',
    ]);
    expect(formatWeekdayRange('2027-01-09', '2027-01-10')).toBe('Sat – Sun');
    expect(formatWeekdayRange('2027-01-09', '2027-01-09')).toBe('Sat');
  });
});

describe('itinerary', () => {
  it('shows altitude, distance, stay and meals, and opens every day at once', async () => {
    renderTrek();
    await trekTitle();
    // 0 ft is a recorded altitude, not a missing one.
    const first = screen.getByTestId('itinerary-details-1');
    expect(first).toHaveTextContent('Highest point0 ft');
    expect(first).toHaveTextContent('On foot2.5 km');
    expect(first).toHaveTextContent('StayHomestay');
    expect(first).toHaveTextContent('MealsDinner');
    // Collapsed days still show altitude and distance.
    expect(screen.getByTestId('itinerary-glance-2')).toHaveTextContent('12,500 ft · 9 km');
    expect(screen.queryByTestId('itinerary-details-2')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(screen.getByTestId('itinerary-details-2')).toHaveTextContent('Breakfast, Lunch, Dinner');
    expect(screen.getByText('Drive back.')).toBeInTheDocument();
    expect(screen.queryByTestId('itinerary-details-3')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
    await waitFor(() => expect(screen.queryByTestId('itinerary-details-1')).not.toBeInTheDocument());
  });
});

describe('section links', () => {
  it('lists only sections on the page and scrolls without loading the trek again', async () => {
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
    const state = renderTrek({ path: '/destinations/kedarkantha?batch=b2#pickup' });
    await trekTitle();
    await waitFor(() => expect(scrolled).toContain('pickup'));

    const nav = screen.getByRole('navigation', { name: 'Trek sections' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'Overview',
      'Dates',
      'Elevation',
      'Itinerary',
      'Inclusions',
      'Packing',
      'Pickup',
      'Cancellation',
      'Questions',
    ]);
    for (const link of links) {
      const [, hash] = link.getAttribute('href')!.split('#');
      expect(document.getElementById(hash)).not.toBeNull();
      // Shared choices stay in the address.
      expect(link.getAttribute('href')).toContain('?batch=b2#');
    }
    fireEvent.click(within(nav).getByRole('link', { name: 'Cancellation' }));
    fireEvent.click(within(nav).getByRole('link', { name: 'Cancellation' }));
    await waitFor(() => expect(scrolled.filter((id) => id === 'cancellation')).toHaveLength(2));
    expect(state.tripRequests).toBe(1);
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });
});

describe('booking sheet on phones', () => {
  const openSheet = async () => {
    await trekTitle();
    fireEvent.click(screen.getByRole('button', { name: /Change date, package or travellers/ }));
    return screen.findByRole('dialog', { name: 'Plan your booking' });
  };

  it('changes the same choice the page uses and shows the server total', async () => {
    const state = renderTrek();
    await trekTitle();
    expect(state.quotes).toHaveLength(0);
    const sheet = await openSheet();
    fireEvent.change(within(sheet).getByLabelText('Package'), { target: { value: 'dehradun' } });
    fireEvent.change(within(sheet).getByLabelText('Departure'), { target: { value: 'b2' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'More travellers' }));

    await waitFor(() =>
      expect(within(sheet).getByTestId('booking-total')).toHaveTextContent('Total₹8,888'),
    );
    expect(within(sheet).getByTestId('booking-total')).toHaveTextContent('Pay now from₹2,000');
    expect(within(sheet).getByTestId('booking-total')).toHaveTextContent('Balance later₹6,888');
    expect(state.quotes.at(-1)).toMatchObject({ batchId: 'b2', packageId: 'dehradun', seatCount: 2 });

    const href = '/book/b2?package=dehradun&seats=2';
    expect(within(sheet).getByRole('link', { name: 'Book Now' })).toHaveAttribute('href', href);
    const bar = screen.getByTestId('trek-action-bar');
    expect(bar).toHaveTextContent('From Dehradun · Batch b2 · 3 seats left');
    expect(within(bar).getByText('Book Now')).toHaveAttribute('href', href);
    expect(screen.getByTestId('enquiry-travellers')).toHaveTextContent('2');
    expect(
      decodeURIComponent(
        within(sheet)
          .getByRole('link', { name: 'Ask on WhatsApp' })
          .getAttribute('href')!
          .replaceAll('+', ' '),
      ),
    ).toContain('From Dehradun');

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('never invents a total when the quote fails', async () => {
    renderTrek({ quoteOk: false });
    const sheet = await openSheet();
    expect(await within(sheet).findByText('The total is confirmed at checkout.')).toBeInTheDocument();
    expect(within(sheet).getByTestId('booking-total')).not.toHaveTextContent('₹');
  });

  it('stops booking for more people than the free seats, in the sheet and the bar', async () => {
    const state = renderTrek({ path: '/destinations/kedarkantha?batch=b2&travellers=4' });
    const bar = await screen.findByTestId('trek-action-bar');
    expect(within(bar).queryByRole('link', { name: 'Book Now' })).not.toBeInTheDocument();
    fireEvent.click(within(bar).getByRole('button', { name: 'Check Seats' }));
    const sheet = await screen.findByRole('dialog', { name: 'Plan your booking' });
    expect(within(sheet).getByRole('alert')).toHaveTextContent('Only 3 seats are left on this date');
    expect(within(sheet).queryByRole('link', { name: 'Book Now' })).not.toBeInTheDocument();
    expect(state.quotes).toHaveLength(0);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Fewer travellers' }));
    expect(within(sheet).getByRole('link', { name: 'Book Now' })).toBeInTheDocument();
  });

  it('keeps chosen gear in the checkout link', async () => {
    renderTrek({ path: '/destinations/kedarkantha?gear=poles:RENT:2' });
    const bar = await screen.findByTestId('trek-action-bar');
    expect(within(bar).getByRole('link', { name: 'Book Now' })).toHaveAttribute(
      'href',
      '/book/b1?package=sankri&gear=poles%3ARENT%3A2',
    );
  });
});

describe('desktop booking card', () => {
  it('replaces the action bar and shows the server total', async () => {
    setDesktop(true);
    renderTrek();
    const card = await screen.findByRole('complementary', { name: 'Booking summary' });
    expect(screen.queryByTestId('trek-action-bar')).not.toBeInTheDocument();
    await waitFor(() => expect(card).toHaveTextContent('Total₹8,888'));
    fireEvent.click(departureCard('Batch b2')!);
    expect(within(card).getByLabelText('Departure')).toHaveValue('b2');
  });

  it('offers only the reopening notice for a closed season', async () => {
    setDesktop(true);
    const state = renderTrek({ trip: { ...TRIP, availabilityStatus: 'SEASONALLY_CLOSED' } });
    const card = await screen.findByRole('complementary', { name: 'Booking summary' });
    expect(within(card).getByRole('link', { name: 'Notify Me' })).toHaveAttribute('href', '#season-notify');
    expect(within(card).queryByLabelText('Departure')).not.toBeInTheDocument();
    expect(state.quotes).toHaveLength(0);
  });
});

describe('departures', () => {
  it('filters by month without changing the chosen date', async () => {
    renderTrek();
    await trekTitle();
    fireEvent.click(screen.getByRole('button', { name: 'Feb 2027' }));
    expect(departureCard('Batch b1')).not.toBeInTheDocument();
    expect(screen.getByText(/Your chosen date is 10 Jan 2027/)).toBeInTheDocument();
    expect(screen.getByTestId('trek-action-bar')).toHaveTextContent('Batch b1');
  });

  it('checks availability when the visitor returns and explains a changed choice', async () => {
    const state = renderTrek();
    await trekTitle();
    const returnToTab = async () => {
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
    };
    // Fresh data is not fetched again.
    await returnToTab();
    expect(state.tripRequests).toBe(1);

    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 61_000);
    state.trip = { ...TRIP, batches: [batch('b1', '2027-01-10', 0), TRIP.batches[1]] };
    await returnToTab();
    expect(await screen.findByText('The date you chose has just filled up.')).toBeInTheDocument();
    expect(screen.getByTestId('trek-action-bar')).toHaveTextContent('Batch b1 · Batch full');

    clock.mockReturnValue(now + 122_000);
    state.trip = { ...TRIP, batches: [TRIP.batches[1]] };
    await returnToTab();
    expect(await screen.findByText(/no longer available. Please check the new date/)).toBeInTheDocument();
    expect(screen.getByTestId('trek-action-bar')).toHaveTextContent('Batch b2');

    fireEvent.click(departureCard('Batch b2')!);
    expect(screen.queryByText(/no longer available/)).not.toBeInTheDocument();
  });

  it('updates seats as soon as the server says they changed', async () => {
    const state = renderTrek({ trip: { ...TRIP, availabilityVersion: 'v1' } as typeof TRIP });
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!;
    const waits: Array<{ since: string; answer: (version: string) => void }> = [];
    vi.mocked(globalThis.fetch).mockImplementation((input, init) => {
      const url = new URL(String(input), 'http://localhost');
      if (!url.pathname.endsWith('/availability')) return base(input, init);
      return new Promise((resolve) => {
        waits.push({
          since: url.searchParams.get('since')!,
          answer: (version) => resolve(new Response(JSON.stringify({ version }), { status: 200 })),
        });
      });
    });
    await trekTitle();
    await waitFor(() => expect(waits).toHaveLength(1));
    expect(waits[0].since).toBe('v1');

    // Nothing changed: it simply waits again, without loading the trek.
    await act(async () => waits[0].answer('v1'));
    await waitFor(() => expect(waits).toHaveLength(2));
    expect(state.tripRequests).toBe(1);

    state.trip = {
      ...TRIP,
      availabilityVersion: 'v2',
      batches: [batch('b1', '2027-01-10', 3), TRIP.batches[1]],
    } as typeof TRIP;
    await act(async () => waits[1].answer('v2'));
    await waitFor(() => expect(departureCard('Batch b1')).toHaveTextContent('17 / 20 filled'));
    await waitFor(() => expect(waits).toHaveLength(3));
    expect(waits[2].since).toBe('v2');
    expect(state.tripRequests).toBe(2);
  });

  it('keeps checking seats while the page stays open and says when it cannot', async () => {
    let poll: (() => void) | undefined;
    const realSetInterval = window.setInterval.bind(window);
    vi.spyOn(window, 'setInterval').mockImplementation(((fn: () => void, ms?: number) => {
      if (ms !== 20_000) return realSetInterval(fn, ms);
      poll = fn;
      return 0;
    }) as typeof window.setInterval);
    const state = renderTrek();
    await trekTitle();
    expect(screen.getByText(/^Seats checked at/)).toBeInTheDocument();

    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 20_000);
    state.trip = { ...TRIP, batches: [batch('b1', '2027-01-10', 3), TRIP.batches[1]] };
    await act(async () => poll!());
    expect(departureCard('Batch b1')).toHaveTextContent('17 / 20 filled');

    const working = vi.mocked(globalThis.fetch).getMockImplementation()!;
    vi.mocked(globalThis.fetch).mockRejectedValue(new TypeError('offline'));
    clock.mockReturnValue(now + 40_000);
    await act(async () => poll!());
    expect(screen.getByText(/^Could not check seats since/)).toBeInTheDocument();
    expect(departureCard('Batch b1')).toHaveTextContent('17 / 20 filled');

    vi.mocked(globalThis.fetch).mockImplementation(working);
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText(/^Seats checked at/)).toBeInTheDocument();
  });
});

describe('sharing', () => {
  it('uses the phone share menu, treats closing it as fine, and still copies the link', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const share = vi.fn().mockRejectedValue(new DOMException('Closed', 'AbortError'));
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    renderTrek();
    await trekTitle();
    fireEvent.click(screen.getByRole('button', { name: 'Share this trek' }));
    await waitFor(() => expect(share).toHaveBeenCalledWith(expect.objectContaining({ title: 'Kedarkantha Trek' })));
    expect(writeText).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(await screen.findByText('Trek link copied to clipboard.')).toBeInTheDocument();
  });
});

describe('gallery', () => {
  const photos = Array.from({ length: 7 }, (_, i) => ({
    url: `https://example.com/${i}.jpg`,
    alt: `View ${i + 1}`,
  }));

  it('shows a five-photo grid on desktop that opens the viewer at the chosen photo', async () => {
    setDesktop(true);
    render(<TrekGallery photos={photos} tripTitle="Kedarkantha" />);
    expect(within(screen.getByTestId('gallery-grid')).getAllByRole('button')).toHaveLength(5);
    const third = screen.getByRole('button', { name: 'Open photo 3: View 3' });
    fireEvent.click(third);
    const viewer = screen.getByTestId('gallery-lightbox');
    expect(within(viewer).getByRole('img', { name: 'View 3' })).toBeInTheDocument();
    fireEvent.click(within(viewer).getByRole('button', { name: 'Show photo 6: View 6' }));
    expect(within(viewer).getByRole('img', { name: 'View 6' })).toBeInTheDocument();
    fireEvent.click(within(viewer).getByRole('button', { name: 'Close photo viewer' }));
    await waitFor(() => expect(third).toHaveFocus());
  });

  it('zooms with a double tap and resets on the next photo', () => {
    render(<TrekGallery photos={photos} tripTitle="Kedarkantha" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open fullscreen photo viewer' }));
    const viewer = screen.getByTestId('gallery-lightbox');
    const zoom = within(viewer).getByRole('button', { name: 'Zoom photo' });
    // jsdom has no PointerEvent, so send the coordinates on a mouse event of that type.
    const tap = (target: HTMLElement) =>
      fireEvent(target, new MouseEvent('pointerdown', { clientX: 5, bubbles: true }));
    const photo = within(viewer).getByRole('img', { name: 'View 1' });
    tap(photo);
    expect(zoom).toHaveAttribute('aria-pressed', 'false');
    tap(photo);
    expect(zoom).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(viewer).getByRole('button', { name: 'Next photo' }));
    expect(zoom).toHaveAttribute('aria-pressed', 'false');
  });
});
