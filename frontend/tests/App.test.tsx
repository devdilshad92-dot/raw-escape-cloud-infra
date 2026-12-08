import { render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { App } from '../src/App';
import type { LandingPageData } from '../src/types/landing';

const MOCK_LANDING: LandingPageData = {
  siteSettings: {
    siteTitle: 'Raw Escape',
    tagline: 'Tours & Expeditions',
    footerSummary: 'Raw Escape Tours & Expeditions',
    whatsappUrl: 'https://wa.me/910000000000',
    socialLinks: [],
  },
  announcement: null,
  hero: {
    headline: 'Explore Guided Treks',
    subheadline: 'Small-batch mountain departures.',
    imageUrl: 'https://example.com/hero.jpg',
    imageAlt: 'Trekkers on ridge',
    ctaLabel: 'View Live Batches',
    ctaHref: '#upcoming-treks-heading',
  },
  categories: [],
  upcomingBatches: [],
  socialGallery: null,
  sections: [
    { key: 'hero', visible: true, order: 1 },
    { key: 'upcoming_batches', visible: true, order: 2 },
  ],
};

describe('App', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads landing data and service health from backend APIs', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/landing')) {
        return new Response(JSON.stringify(MOCK_LANDING), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Explore Guided Treks' })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('Service Status: Operational')).toBeInTheDocument();
    });
  });

  it('renders an error alert when landing API fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/landing')) {
        return new Response('Server error', { status: 503 });
      }
      return new Response('Down', { status: 503 });
    });

    render(<App />);

    expect(await screen.findByRole('alert')).toHaveTextContent(/HTTP 503/i);
    expect(screen.getByText('Service Status: Degraded')).toBeInTheDocument();
  });
});
