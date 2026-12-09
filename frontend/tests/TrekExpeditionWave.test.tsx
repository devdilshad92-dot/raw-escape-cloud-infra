import { fireEvent, render, screen } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi } from 'vitest';
import { TrekDetailPage } from '../src/pages/TrekDetailPage';
import type { SiteSettings, TripDetail } from '../src/types/landing';

const FULL_SETTINGS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: 'Tours & Expeditions',
  footerSummary: 'Raw Escape Tours & Expeditions • Bengaluru',
  whatsappUrl: 'https://wa.me/910000000000',
  socialLinks: [],
  liveWeather: {
    enabled: true,
    heading: 'Trail Conditions & Mountain Weather',
    currentLabel: 'Now at base camp',
    forecastLabel: '5-day forecast',
    trailLabel: 'Trail status',
    unavailableMessage: 'Live weather is currently offline.',
    conditionLabels: {
      CLEAR: 'Clear trail',
      SNOW_COVERED: 'Snow on trail',
      MONSOON_LUSH: 'Monsoon green',
      PERMIT_LIMITED: 'Limited permits',
    },
  },
  costSplitter: {
    enabled: true,
    openLabel: 'Split Cost with Friends',
    heading: 'Split the cost with friends',
    intro: 'Compute per-person share with live quotes.',
    perPersonLabel: 'Each person pays',
    copyLabel: 'Copy quote link',
    copiedMessage: 'Link copied for your group!',
    whatsappLabel: 'Share on WhatsApp',
    shareIntro: 'Our group plan:',
    bookLabel: 'Book for the group',
    note: 'Server-verified quotes.',
  },
  altitudeScale: {
    enabled: true,
    heading: 'Elevation Benchmark Scale',
    subtitle: 'Compare summit height against classic climbs.',
    landmarks: [
      { name: 'Sea Level', altitudeM: 0 },
      { name: 'Munnar / Anamudi', altitudeM: 2695 },
      { name: 'Kedarkantha Summit', altitudeM: 3810 },
    ],
  },
};

const EXPEDITION_TRIP: TripDetail = {
  id: 'trip-1',
  slug: 'kedarkantha-winter-trek',
  title: 'Kedarkantha Winter Trek',
  locationSummary: 'Sankri, Uttarakhand',
  durationLabel: '6D/5N',
  difficulty: 'Moderate',
  maxAltitudeM: 3810,
  trailCondition: 'SNOW_COVERED',
  trailStatusNote: 'Microspikes required above Juda Ka Talab.',
  hasWeatherLocation: true,
  shortDescription: 'Classic Himalayan snow ridge climb.',
  description: 'Ascend through pine forests to the 3,810m summit.',
  basePriceInr: 7999,
  priceFormatted: '₹7,999',
  coverImageUrl: 'https://example.com/kedarkantha.jpg',
  coverImageAlt: 'Kedarkantha snow ridge',
  isFeatured: true,
  categories: [{ id: 'cat-1', slug: 'himalayan', label: 'Himalayan' }],
  upcomingBatchesCount: 1,
  nextBatchDate: '2026-12-24',
  galleryImages: [{ url: 'https://example.com/kedarkantha.jpg', alt: 'Snow ridge' }],
  itinerary: [{ day: 1, title: 'Drive to Sankri', description: 'Arrive at base camp.' }],
  inclusions: ['Permits'],
  exclusions: ['Personal boots'],
  pickupPoints: [{ name: 'Dehradun ISBT', time: '06:30 AM', location: 'Main gate' }],
  gearItems: [
    { id: 'gear-1', name: 'Microspikes', rentPriceInr: 400, buyPriceInr: null, notes: null },
  ],
  packages: [
    { id: 'pkg-base', name: 'Ex-Sankri', priceInr: 7999 },
    { id: 'pkg-ddn', name: 'Ex-Dehradun', priceInr: 9999 },
  ],
  batches: [
    {
      id: 'batch-kk-1',
      tripId: 'trip-1',
      batchCode: 'KK-DEC24',
      startDate: '2026-12-24',
      endDate: '2026-12-29',
      priceInr: 7999,
      priceFormatted: '₹7,999',
      totalSeats: 20,
      bookedSeats: 10,
      reservedSeats: 0,
      seatsFilled: 10,
      seatsLeft: 10,
      status: 'OPEN',
    },
  ],
};

function renderPage(initialUrl: string) {
  return render(
    <MotionConfig reducedMotion="user">
      <MemoryRouter initialEntries={[initialUrl]}>
        <Routes>
          <Route path="/destinations/:slug" element={<TrekDetailPage />} />
          <Route path="/book/:batchId" element={<div>Checkout Route</div>} />
        </Routes>
      </MemoryRouter>
    </MotionConfig>,
  );
}

describe('TrekDetailPage altitude scale and Q&A', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the altitude landmark scale and submits a Q&A question', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(FULL_SETTINGS), { status: 200 });
      }
      if (url.endsWith('/api/public/trips/kedarkantha-winter-trek')) {
        return new Response(JSON.stringify(EXPEDITION_TRIP), { status: 200 });
      }
      if (url.endsWith('/api/public/trips/kedarkantha-winter-trek/weather')) {
        return new Response(
          JSON.stringify({
            available: true,
            current: { temperatureC: -3.2, weatherCode: 71, windKph: 14 },
            daily: [
              { date: '2026-12-24', weatherCode: 71, maxC: 2, minC: -6, precipitationChance: 60 },
            ],
            fetchedAt: '2026-12-09T10:00:00Z',
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/public/trips/kedarkantha-winter-trek/questions')) {
        if (init?.method === 'POST') {
          return new Response(
            JSON.stringify({ message: 'Thank you! An expedition leader will reply shortly.' }),
            { status: 202 },
          );
        }
        return new Response(
          JSON.stringify([
            {
              id: 'q-1',
              askerName: 'Riya',
              questionText: 'Are crampons provided at base camp?',
              answerText: 'Yes, you can rent microspikes during checkout.',
              answeredAt: '2026-12-08T12:00:00Z',
              createdAt: '2026-12-08T10:00:00Z',
            },
          ]),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/public/pricing/quote')) {
        return new Response(
          JSON.stringify({
            batchId: 'batch-kk-1',
            seatCount: 4,
            packageId: 'pkg-ddn',
            packageName: 'Ex-Dehradun',
            unitPriceInr: 9999,
            subtotalInr: 39996,
            groupDiscountPercent: null,
            groupDiscountInr: 0,
            groupDiscountMinSeats: null,
            promoCode: null,
            promoDiscountInr: 0,
            promoError: null,
            referralCode: null,
            referralDiscountInr: 0,
            referralError: null,
            gearAddons: [],
            addonsTotalInr: 800,
            fareTotalInr: 39996,
            totalInr: 40796,
            totalFormatted: '₹40,796',
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });

    renderPage('/destinations/kedarkantha-winter-trek?batch=batch-kk-1');

    // Altitude scale (weather and the cost splitter have their own test files)
    expect(await screen.findByTestId('altitude-landmark-scale')).toBeInTheDocument();
    expect(screen.getByText('Kedarkantha Winter Trek (This trek)')).toBeInTheDocument();
    expect(screen.getByText('Munnar / Anamudi')).toBeInTheDocument();

    // Item 5: Q&A section displays approved questions & submits new question
    expect(screen.getByTestId('trip-questions-section')).toBeInTheDocument();
    expect(screen.getByText('Are crampons provided at base camp?')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Kiran Rao' } });
    fireEvent.change(screen.getByLabelText('Your question'), {
      target: { value: 'What is the sleeping bag temperature rating?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ask Expedition Leader' }));

    expect(
      await screen.findByText('Thank you! An expedition leader will reply shortly.'),
    ).toBeInTheDocument();
  });
});

