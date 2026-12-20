import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { onTestFinished, vi } from 'vitest';
import { TrekDetailPage } from '../src/pages/TrekDetailPage';
import type { SiteSettings, TripDetail } from '../src/types/landing';

const MOCK_SETTINGS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: 'Tours & Expeditions',
  footerSummary: 'Raw Escape Tours & Expeditions • Bengaluru',
  whatsappUrl: 'https://wa.me/910000000000',
  socialLinks: [],
};

const MOCK_TRIP_DETAIL: TripDetail = {
  id: 'trip-1',
  slug: 'netravathi-peak',
  title: 'Netravathi Peak Trek',
  locationSummary: 'Chikmagalur, Karnataka',
  durationLabel: '2D/1N',
  difficulty: 'Moderate',
  shortDescription: 'Mist-laden shola forest climb.',
  description: 'A guided Western Ghats ascent through shola forests and misty grasslands.',
  basePriceInr: 2599,
  priceFormatted: '₹2,599',
  coverImageUrl: 'https://example.com/netravathi-1.jpg',
  coverImageAlt: 'Netravathi mist ridge',
  isFeatured: true,
  categories: [{ id: 'cat-1', slug: 'weekend', label: 'Weekend Treks' }],
  upcomingBatchesCount: 2,
  nextBatchDate: '2026-12-19',
  galleryImages: [
    {
      url: 'https://example.com/netravathi-1.jpg',
      alt: 'Morning fog on Netravathi trail',
      caption: 'Dawn ascent through shola forest',
    },
    {
      url: 'https://example.com/netravathi-2.jpg',
      alt: 'Summit grassy ridge',
      caption: 'Kudremukh valley view',
    },
  ],
  itinerary: [
    {
      day: 1,
      title: 'Overnight Departure & Forest Climb',
      description: 'Reach Kalasa homestay, breakfast, and 6km guided trek to summit.',
    },
    {
      day: 2,
      title: 'Sunrise Point & Return',
      description: 'Explore nearby tea estates before boarding return coach.',
    },
  ],
  inclusions: ['Non-AC pushback transport from Bengaluru', 'Forest entry permits'],
  exclusions: ['Personal trekking gear', 'Meals during highway transit'],
  pickupPoints: [
    { name: 'Indiranagar', time: '09:30 PM', location: '100ft Road Metro Station' },
    { name: 'Yeshwanthpur', time: '10:30 PM', location: 'Govardhan Theatre' },
  ],
  batches: [
    {
      id: 'batch-full',
      tripId: 'trip-1',
      batchCode: 'Batch #37',
      startDate: '2026-12-12',
      endDate: '2026-12-13',
      priceInr: 2599,
      priceFormatted: '₹2,599',
      totalSeats: 20,
      bookedSeats: 20,
      reservedSeats: 0,
      seatsFilled: 20,
      seatsLeft: 0,
      status: 'OPEN',
    },
    {
      id: 'batch-open',
      tripId: 'trip-1',
      batchCode: 'Batch #38',
      startDate: '2026-12-19',
      endDate: '2026-12-20',
      priceInr: 2799,
      priceFormatted: '₹2,799',
      totalSeats: 20,
      bookedSeats: 14,
      reservedSeats: 2,
      seatsFilled: 16,
      seatsLeft: 4,
      status: 'OPEN',
    },
  ],
};

function renderTrekDetail(slug = 'netravathi-peak') {
  return render(
    <MotionConfig reducedMotion="user">
      <MemoryRouter initialEntries={[`/destinations/${slug}`]}>
        <Routes>
          <Route path="/destinations/:slug" element={<TrekDetailPage />} />
        </Routes>
      </MemoryRouter>
    </MotionConfig>,
  );
}

describe('TrekDetailPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens the departure named by ?batch= (homepage date pills link here)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify(MOCK_TRIP_DETAIL), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });
    render(
      <MotionConfig reducedMotion="user">
        <MemoryRouter initialEntries={['/destinations/netravathi-peak?batch=batch-full']}>
          <Routes>
            <Route path="/destinations/:slug" element={<TrekDetailPage />} />
          </Routes>
        </MemoryRouter>
      </MotionConfig>,
    );
    // The full batch #37 is chosen over the first available one, so the bar offers the waitlist.
    expect(await screen.findByRole('button', { name: 'Join Waitlist' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Book Now' })).not.toBeInTheDocument();
  });

  it('renders gallery, itinerary accordion, inclusions, exclusions, pickup points, and batch selector', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify(MOCK_TRIP_DETAIL), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderTrekDetail();

    expect(await screen.findByRole('heading', { name: 'Netravathi Peak Trek' })).toBeInTheDocument();
    expect(screen.getByText('Forest entry permits')).toBeInTheDocument();
    expect(screen.getByText('Personal trekking gear')).toBeInTheDocument();
    expect(screen.getByText('Indiranagar')).toBeInTheDocument();

    // First available batch (#38) is selected by default
    const reserveLink = screen.getByRole('link', { name: 'Book Now' });
    expect(reserveLink).toHaveAttribute('href', '/book/batch-open');

    // Switching to the sold-out batch points the sticky CTA at the waitlist form
    fireEvent.click(screen.getByRole('button', { name: /batch #37/i }));
    expect(screen.getByRole('link', { name: 'Join Waitlist' })).toHaveAttribute(
      'href',
      '#batch-waitlist',
    );
    expect(screen.getByTestId('trek-action-context')).toHaveTextContent('Batch full');
    expect(screen.getByRole('button', { name: 'Join Waitlist' })).toBeInTheDocument();

    // Switch back to open batch
    fireEvent.click(screen.getByRole('button', { name: /batch #38/i }));
    expect(screen.getByRole('link', { name: 'Book Now' })).toHaveAttribute(
      'href',
      '/book/batch-open',
    );

    // Gallery thumbnail switcher
    const secondThumb = screen.getByRole('button', { name: /view gallery image 2/i });
    fireEvent.click(secondThumb);
    expect(secondThumb).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Kudremukh valley view')).toBeInTheDocument();

    // Accordion day 2 expands
    fireEvent.click(screen.getByRole('button', { name: /day 2/i }));
    expect(
      await screen.findByText('Explore nearby tea estates before boarding return coach.'),
    ).toBeInTheDocument();

    // Share button displays status feedback
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Share this trek' }));
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/copied to clipboard/i);
    });
  });

  it('shows an error alert with navigation back to destinations when trip lookup fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/trips/')) {
        return new Response('Not found', { status: 404 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderTrekDetail('missing-trek');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("This trek isn't available");
    expect(alert).not.toHaveTextContent(/HTTP 404/i);
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Destinations' })).toHaveAttribute(
      'href',
      '/destinations',
    );
  });

  it('offers retry when the trek fails to load for other reasons', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/trips/')) {
        return new Response('Server error', { status: 500 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderTrekDetail();

    expect(await screen.findByRole('alert')).toHaveTextContent('Trek details unavailable');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('renders CMS trust badges from public settings', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(
          JSON.stringify({ ...MOCK_SETTINGS, trustBadges: ['Group discounts available'] }),
          { status: 200 },
        );
      }
      if (url.includes('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify(MOCK_TRIP_DETAIL), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderTrekDetail();

    expect(await screen.findByRole('region', { name: 'Why travel with us' })).toHaveTextContent(
      'Group discounts available',
    );
  });

  it('shows the automatic group discount note only when the trip configures one', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/trips/netravathi-peak')) {
        return new Response(
          JSON.stringify({ ...MOCK_TRIP_DETAIL, groupDiscountMinSeats: 4, groupDiscountPercent: 8 }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderTrekDetail();

    expect(await screen.findByTestId('group-discount-note')).toHaveTextContent(
      'Book 4 or more seats together and save 8% automatically',
    );
  });

  it('pre-fills the WhatsApp enquiry with the trip, chosen batch, and traveller count', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify(MOCK_TRIP_DETAIL), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderTrekDetail();

    const ask = await screen.findByRole('link', { name: 'Ask on WhatsApp' });
    fireEvent.click(screen.getByRole('button', { name: 'More travellers' }));
    fireEvent.click(screen.getByRole('button', { name: 'More travellers' }));
    expect(screen.getByTestId('enquiry-travellers')).toHaveTextContent('3');

    const href = new URL(ask.getAttribute('href') ?? '');
    expect(href.origin + href.pathname).toBe(new URL(MOCK_SETTINGS.whatsappUrl ?? '').href);
    const text = href.searchParams.get('text') ?? '';
    expect(text).toContain(MOCK_TRIP_DETAIL.title);
    expect(text).toContain('We are 3 travellers');
    expect(screen.getByRole('link', { name: 'Chat on WhatsApp' })).toHaveAttribute(
      'href',
      ask.getAttribute('href'),
    );
  });

  it('shows the max altitude only when the trip sets one', async () => {
    let detail: TripDetail = { ...MOCK_TRIP_DETAIL, maxAltitudeM: 1850 };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify(detail), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    const { unmount } = renderTrekDetail();
    expect(await screen.findByTestId('trip-max-altitude')).toHaveTextContent('1,850 m');
    unmount();

    detail = MOCK_TRIP_DETAIL;
    renderTrekDetail();
    expect(await screen.findByRole('heading', { name: 'Netravathi Peak Trek' })).toBeInTheDocument();
    expect(screen.queryByTestId('trip-max-altitude')).not.toBeInTheDocument();
  });

  it('shows CMS FAQs on the trek page', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.endsWith('/api/public/faqs')) {
        return new Response(
          JSON.stringify([
            { id: 'f1', question: 'Is it safe?', answer: 'Yes.', category: 'Safety' },
          ]),
          { status: 200 },
        );
      }
      if (url.includes('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify(MOCK_TRIP_DETAIL), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderTrekDetail();

    const question = await screen.findByRole('button', { name: 'Is it safe?' });
    fireEvent.click(question);
    expect(screen.getByRole('region', { name: 'Is it safe?' })).toHaveTextContent('Yes.');
  });

  it('shows How to Reach notes and the cancellation policy when configured', async () => {
    let detail: TripDetail = {
      ...MOCK_TRIP_DETAIL,
      howToReach: { bus: 'KSRTC to Kottigehara', train: null, air: 'Mangaluru airport', road: null },
      cancellationPolicy: 'Full refund up to 15 days before.\nNo refund after 7 days.',
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify(detail), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    const { unmount } = renderTrekDetail();
    expect(await screen.findByRole('heading', { name: 'How to Reach' })).toBeInTheDocument();
    // One tab per configured way to travel; the others are left out.
    const modes = screen.getByRole('tablist', { name: 'Travel modes' });
    expect(within(modes).getAllByRole('tab')).toHaveLength(2);
    fireEvent.click(within(modes).getByRole('tab', { name: 'By Bus' }));
    expect(await screen.findByTestId('how-to-reach-bus')).toHaveTextContent('KSRTC to Kottigehara');
    fireEvent.click(within(modes).getByRole('tab', { name: 'By Air' }));
    expect(await screen.findByTestId('how-to-reach-air')).toHaveTextContent('Mangaluru airport');
    expect(screen.getByRole('heading', { name: 'Cancellation Policy' })).toBeInTheDocument();
    expect(screen.getByText(/No refund after 7 days/)).toBeInTheDocument();
    unmount();

    detail = MOCK_TRIP_DETAIL;
    renderTrekDetail();
    expect(await screen.findByRole('heading', { name: 'Netravathi Peak Trek' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'How to Reach' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Cancellation Policy' })).not.toBeInTheDocument();
  });

  it('scrolls to the itinerary when opened from a homepage card (#itinerary)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify(MOCK_TRIP_DETAIL), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });
    const original = Element.prototype.scrollIntoView;
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    onTestFinished(() => {
      Element.prototype.scrollIntoView = original;
    });
    render(
      <MotionConfig reducedMotion="user">
        <MemoryRouter initialEntries={['/destinations/netravathi-peak#itinerary']}>
          <Routes>
            <Route path="/destinations/:slug" element={<TrekDetailPage />} />
          </Routes>
        </MemoryRouter>
      </MotionConfig>,
    );
    await screen.findByRole('heading', { name: 'Day-by-Day Itinerary' });
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    expect(scrollIntoView.mock.contexts[0]).toHaveAttribute('id', 'itinerary');
  });
});
