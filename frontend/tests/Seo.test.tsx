import { render, screen, waitFor } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Seo } from '../src/components/seo/Seo';
import { TrekDetailPage } from '../src/pages/TrekDetailPage';
import type { SiteSettings, TripDetail } from '../src/types/landing';
import {
  buildPageTitle,
  getPublicSiteUrl,
  serializeJsonLd,
  toAbsoluteUrl,
  truncateDescription,
} from '../src/utils/seo';
import { buildTouristTripJsonLd } from '../src/utils/structuredData';

const SETTINGS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: 'Tours & Expeditions',
  footerSummary: 'Small-batch treks',
  whatsappUrl: null,
  socialLinks: [],
};

const TRIP: TripDetail = {
  id: 'trip-1',
  slug: 'netravathi-peak',
  title: 'Netravathi Peak Trek',
  locationSummary: 'Chikmagalur, Karnataka',
  durationLabel: '2D/1N',
  difficulty: 'Moderate',
  shortDescription: 'Mist-laden shola forest climb.',
  description: 'A guided Western Ghats ascent.',
  basePriceInr: 2599,
  priceFormatted: '₹2,599',
  coverImageUrl: 'https://cdn.example.com/cover.jpg',
  coverImageAlt: 'Netravathi ridge',
  isFeatured: true,
  categories: [],
  upcomingBatchesCount: 2,
  nextBatchDate: '2026-12-19',
  galleryImages: [{ url: '/media/ridge.jpg', alt: 'Ridge' }],
  itinerary: [
    { day: 2, title: 'Sunrise & Return', description: 'Tea estates and return coach.' },
    { day: 1, title: 'Forest Climb', description: '6km guided trek to the summit.' },
  ],
  inclusions: [],
  exclusions: [],
  pickupPoints: [],
  batches: [
    {
      id: 'full',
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
      id: 'open',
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

function headMeta(selector: string): string | null {
  return document.head.querySelector(selector)?.getAttribute('content') ?? null;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('SEO helpers', () => {
  it('builds page titles from CMS site title', () => {
    expect(buildPageTitle('Explore Destinations', 'Raw Escape')).toBe(
      'Explore Destinations | Raw Escape',
    );
    expect(buildPageTitle('Tours & Expeditions', 'Raw Escape', true)).toBe(
      'Raw Escape | Tours & Expeditions',
    );
    expect(buildPageTitle(null, 'Raw Escape')).toBe('Raw Escape');
    expect(buildPageTitle('Raw Escape', 'Raw Escape')).toBe('Raw Escape');
    expect(buildPageTitle(undefined, undefined)).toBeNull();
  });

  it('normalizes and truncates descriptions to 160 characters', () => {
    expect(truncateDescription('  Small   batch\ntreks ')).toBe('Small batch treks');
    const long = 'Trek '.repeat(60);
    const result = truncateDescription(long) ?? '';
    expect(result.length).toBeLessThanOrEqual(160);
    expect(result.endsWith('…')).toBe(true);
    expect(truncateDescription('   ')).toBeNull();
  });

  it('escapes JSON-LD so CMS text cannot close the script element', () => {
    const output = serializeJsonLd({ name: '</script><script>alert(1)</script> & co' });
    expect(output).not.toContain('</script>');
    expect(output).not.toContain('<');
    expect(JSON.parse(output)).toEqual({ name: '</script><script>alert(1)</script> & co' });
  });

  it('only accepts http(s) origins and resolves same-origin paths', () => {
    vi.stubEnv('VITE_PUBLIC_SITE_URL', 'https://rawescape.in/');
    expect(getPublicSiteUrl()).toBe('https://rawescape.in');
    vi.stubEnv('VITE_PUBLIC_SITE_URL', 'javascript:alert(1)');
    expect(getPublicSiteUrl()).toBeNull();

    expect(toAbsoluteUrl('/media/a.jpg', 'https://rawescape.in')).toBe(
      'https://rawescape.in/media/a.jpg',
    );
    expect(toAbsoluteUrl('https://cdn.example.com/a.jpg', null)).toBe(
      'https://cdn.example.com/a.jpg',
    );
    expect(toAbsoluteUrl('//evil.com/a.jpg', 'https://rawescape.in')).toBeNull();
    expect(toAbsoluteUrl('/media/a.jpg', null)).toBeNull();
  });
});

describe('buildTouristTripJsonLd', () => {
  it('maps trip, itinerary, batch offers, and provider to schema.org TouristTrip', () => {
    const data = buildTouristTripJsonLd(TRIP, {
      siteTitle: 'Raw Escape',
      origin: 'https://rawescape.in',
    });

    expect(data).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'TouristTrip',
      name: 'Netravathi Peak Trek',
      description: 'Mist-laden shola forest climb.',
      url: 'https://rawescape.in/destinations/netravathi-peak',
      image: ['https://cdn.example.com/cover.jpg', 'https://rawescape.in/media/ridge.jpg'],
      provider: { '@type': 'Organization', name: 'Raw Escape', url: 'https://rawescape.in' },
    });
    const itinerary = data.itinerary as { itemListElement: Array<Record<string, unknown>> };
    expect(itinerary.itemListElement.map((item) => item.position)).toEqual([1, 2]);
    expect(itinerary.itemListElement[0].name).toBe('Day 1: Forest Climb');

    expect(data.offers).toEqual([
      expect.objectContaining({
        name: 'Batch #37',
        price: 2599,
        priceCurrency: 'INR',
        availability: 'https://schema.org/SoldOut',
      }),
      expect.objectContaining({
        name: 'Batch #38',
        price: 2799,
        availability: 'https://schema.org/InStock',
        validThrough: '2026-12-19',
      }),
    ]);
  });

  it('omits URLs and empty sections when no public origin or data is available', () => {
    const data = buildTouristTripJsonLd(
      { ...TRIP, itinerary: [], batches: [], galleryImages: [] },
      { siteTitle: null, origin: null },
    );

    expect(data).not.toHaveProperty('url');
    expect(data).not.toHaveProperty('itinerary');
    expect(data).not.toHaveProperty('offers');
    expect(data).not.toHaveProperty('provider');
    expect(data.image).toEqual(['https://cdn.example.com/cover.jpg']);
  });
});

describe('<Seo>', () => {
  it('renders title, description, canonical, and OpenGraph tags for public pages', async () => {
    vi.stubEnv('VITE_PUBLIC_SITE_URL', 'https://rawescape.in');

    render(
      <HelmetProvider>
        <Seo
          title="Explore Destinations"
          siteTitle="Raw Escape"
          description="Browse upcoming treks."
          path="/destinations"
          image="/media/hero.jpg"
          imageAlt="Trekkers"
        />
      </HelmetProvider>,
    );

    await waitFor(() => expect(document.title).toBe('Explore Destinations | Raw Escape'));
    expect(headMeta('meta[name="description"]')).toBe('Browse upcoming treks.');
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://rawescape.in/destinations',
    );
    expect(headMeta('meta[property="og:url"]')).toBe('https://rawescape.in/destinations');
    expect(headMeta('meta[property="og:image"]')).toBe('https://rawescape.in/media/hero.jpg');
    expect(headMeta('meta[property="og:site_name"]')).toBe('Raw Escape');
    expect(headMeta('meta[name="twitter:card"]')).toBe('summary_large_image');
    expect(headMeta('meta[name="robots"]')).toBeNull();
  });

  it('marks private pages noindex without canonical, OpenGraph, or JSON-LD', async () => {
    vi.stubEnv('VITE_PUBLIC_SITE_URL', 'https://rawescape.in');

    render(
      <HelmetProvider>
        <Seo
          title="Booking Confirmation"
          siteTitle="Raw Escape"
          path="/booking/RE-123"
          noindex
          jsonLd={{ '@type': 'Thing' }}
        />
      </HelmetProvider>,
    );

    await waitFor(() => expect(headMeta('meta[name="robots"]')).toBe('noindex, nofollow'));
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
    expect(document.head.querySelector('meta[property^="og:"]')).toBeNull();
    expect(document.querySelector('script[type="application/ld+json"]')).toBeNull();
  });

  it('omits canonical URLs when VITE_PUBLIC_SITE_URL is not configured', async () => {
    vi.stubEnv('VITE_PUBLIC_SITE_URL', '');

    render(
      <HelmetProvider>
        <Seo title="Explore" siteTitle="Raw Escape" path="/destinations" />
      </HelmetProvider>,
    );

    await waitFor(() => expect(document.title).toBe('Explore | Raw Escape'));
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
  });
});

describe('TrekDetailPage SEO', () => {
  it('sets trip metadata and TouristTrip JSON-LD from the trip API', async () => {
    vi.stubEnv('VITE_PUBLIC_SITE_URL', 'https://rawescape.in');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) return new Response(JSON.stringify(SETTINGS));
      if (url.includes('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify(TRIP));
      }
      return new Response(JSON.stringify({ state: 'operational', summary: 'ok' }));
    });

    render(
      <HelmetProvider>
        <MotionConfig reducedMotion="user">
          <MemoryRouter initialEntries={['/destinations/netravathi-peak']}>
            <Routes>
              <Route path="/destinations/:slug" element={<TrekDetailPage />} />
            </Routes>
          </MemoryRouter>
        </MotionConfig>
      </HelmetProvider>,
    );

    await screen.findByRole('heading', { name: 'Netravathi Peak Trek' });
    await waitFor(() => expect(document.title).toBe('Netravathi Peak Trek | Raw Escape'));
    expect(headMeta('meta[name="description"]')).toBe('Mist-laden shola forest climb.');
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://rawescape.in/destinations/netravathi-peak',
    );

    const script = document.querySelector('script[type="application/ld+json"]');
    expect(script).not.toBeNull();
    const jsonLd = JSON.parse(script?.textContent ?? '{}') as Record<string, unknown>;
    expect(jsonLd['@type']).toBe('TouristTrip');
    expect(jsonLd.name).toBe('Netravathi Peak Trek');
  });
});
