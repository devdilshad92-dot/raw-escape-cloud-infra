import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { LandingPage } from '../src/pages/LandingPage';
import type { LandingPageData, PublicServiceStatus } from '../src/types/landing';
import { SECTION_COPY } from './fixtures/sectionCopy';

const FIXTURE_DATA: LandingPageData = {
  siteSettings: {
    sectionCopy: SECTION_COPY,
    siteTitle: 'Raw Escape',
    tagline: 'Tours & Expeditions',
    footerSummary: 'Raw Escape Tours & Expeditions • Bengaluru & Dehradun',
    whatsappUrl: 'https://wa.me/910000000000',
    socialLinks: [
      { id: 'ig', platform: 'instagram', label: 'Instagram', url: 'https://instagram.com/test' },
      { id: 'yt', platform: 'youtube', label: 'YouTube', url: 'https://youtube.com/test' },
    ],
  },
  announcement: {
    id: 'ann-1',
    message: 'Batch #38: 4 seats left',
    ctaLabel: 'View',
    ctaHref: '#upcoming-treks-heading',
    isVisible: true,
  },
  hero: {
    headline: "Let's escape | Raw world | Real peoples",
    subheadline: 'Small-batch guided treks.',
    imageUrl: 'https://example.com/hero.jpg',
    imageAlt: 'Trekkers walking on ridge',
    ctaLabel: 'View Live Batches',
    ctaHref: '#upcoming-treks-heading',
  },
  categories: [
    { id: 'cat-1', slug: 'weekend', label: 'Weekend Treks' },
    { id: 'cat-2', slug: 'himalayan', label: 'Himalayan' },
  ],
  upcomingBatches: [
    {
      id: 'batch-1',
      tripSlug: 'netravathi-peak',
      batchCode: 'Batch #38',
      title: 'Netravathi Peak Trek',
      locationSummary: 'Chikmagalur, Western Ghats',
      durationLabel: '2D/1N',
      priceFormatted: '₹2,599',
      seatsLeft: 4,
      seatsFilled: 16,
      totalSeats: 20,
      imageUrl: 'https://example.com/netravathi.jpg',
      imageAlt: 'Netravathi Peak',
      categorySlugs: ['weekend'],
    },
    {
      id: 'batch-2',
      tripSlug: 'kedarkantha',
      batchCode: 'Batch #14',
      title: 'Kedarkantha Trek',
      locationSummary: 'Sankri, Uttarakhand',
      durationLabel: '5D/4N',
      priceFormatted: '₹4,999',
      seatsLeft: 0,
      seatsFilled: 20,
      totalSeats: 20,
      imageUrl: 'https://example.com/kedarkantha.jpg',
      imageAlt: 'Kedarkantha',
      categorySlugs: ['himalayan'],
    },
  ],
  socialGallery: {
    heading: 'Trail Moments',
    subtitle: 'Recent dispatches',
    ctaLabel: 'Follow',
    ctaUrl: 'https://instagram.com/test',
    moments: [
      {
        id: 'm-1',
        caption: 'Ridge Walk',
        imageUrl: 'https://example.com/m1.jpg',
        imageAlt: 'Ridge Walk photo',
        postUrl: 'https://instagram.com/p/1',
      },
    ],
  },
  sections: [
    { key: 'hero', visible: true, order: 1 },
    { key: 'upcoming_batches', visible: true, order: 2 },
    { key: 'social_gallery', visible: true, order: 3 },
  ],
};

const OPERATIONAL_STATUS: PublicServiceStatus = {
  state: 'operational',
  summary: 'Booking API and public storefront are reachable.',
  lastCheckedAt: '2026-12-08T10:00:00.000Z',
};

function renderPage(overrides: Partial<Parameters<typeof LandingPage>[0]> = {}) {
  return render(
    <MotionConfig reducedMotion="user">
      <MemoryRouter>
        <LandingPage
          data={FIXTURE_DATA}
          isLoading={false}
          error={null}
          serviceStatus={OPERATIONAL_STATUS}
          onRetry={vi.fn()}
          onRefreshStatus={vi.fn()}
          {...overrides}
        />
      </MemoryRouter>
    </MotionConfig>,
  );
}

describe('LandingPage', () => {
  it('scrolls to the section named in the URL hash once the page has loaded', () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      render(
        <MotionConfig reducedMotion="user">
          <MemoryRouter initialEntries={['/#upcoming-batches']}>
            <LandingPage
              data={FIXTURE_DATA}
              isLoading={false}
              error={null}
              serviceStatus={OPERATIONAL_STATUS}
              onRetry={vi.fn()}
              onRefreshStatus={vi.fn()}
            />
          </MemoryRouter>
        </MotionConfig>,
      );
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView.mock.contexts[0]).toHaveAttribute('id', 'upcoming-batches');
    } finally {
      // jsdom has no scrollIntoView; remove the stub so other tests see the real environment.
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it('renders CMS sections, batch cards, seat progressbars, gallery, and WhatsApp link', () => {
    renderPage();

    expect(screen.getByText('Batch #38: 4 seats left')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /let's escape \| raw world \| real peoples/i }),
    ).toBeInTheDocument();
    expect(screen.getByText('Netravathi Peak Trek')).toBeInTheDocument();
    expect(screen.getByText('Kedarkantha Trek')).toBeInTheDocument();
    expect(screen.getByText('2 active treks')).toBeInTheDocument();

    const progressBars = screen.getAllByRole('progressbar');
    expect(progressBars[0]).toHaveAttribute('aria-valuenow', '80');
    expect(progressBars[1]).toHaveAttribute('aria-valuenow', '100');

    expect(screen.getByRole('button', { name: 'Batch Full' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Chat on WhatsApp' })).toHaveAttribute(
      'href',
      'https://wa.me/910000000000',
    );
    expect(screen.getByRole('heading', { name: 'Trail Moments' })).toBeInTheDocument();
  });

  it('renders CMS logo image in the navbar when logoUrl is provided', () => {
    renderPage({
      data: {
        ...FIXTURE_DATA,
        siteSettings: {
          ...FIXTURE_DATA.siteSettings,
          logoUrl: 'https://example.com/logo.svg',
        },
      },
    });

    expect(screen.getByAltText('Raw Escape logo')).toHaveAttribute(
      'src',
      'https://example.com/logo.svg',
    );
  });

  it('filters upcoming batches by category pill', async () => {
    renderPage();

    const weekendBtn = screen.getByRole('button', { name: 'Weekend Treks' });
    fireEvent.click(weekendBtn);

    expect(weekendBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('1 active trek')).toBeInTheDocument();
    expect(screen.getByText('Netravathi Peak Trek')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText('Kedarkantha Trek')).not.toBeInTheDocument();
    });
  });

  it.each(['onlineBookingEnabled', 'onlinePaymentsEnabled'])(
    'shows a pause instead of opening the reservation modal when %s is false',
    (flag) => {
      renderPage({
        data: {
          ...FIXTURE_DATA,
          siteSettings: { ...FIXTURE_DATA.siteSettings, [flag]: false },
        },
      });
      expect(screen.getAllByText('Online booking paused')).toHaveLength(FIXTURE_DATA.upcomingBatches.length);
      expect(screen.queryByRole('button', { name: 'Reserve Seat' })).not.toBeInTheDocument();
    },
  );

  it('opens and closes the reservation modal when clicking Reserve Seat', async () => {
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Reserve Seat' }));

    const dialog = screen.getByRole('dialog', { name: 'Reserve Batch Seat' });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continue to Trekker Info' })).toHaveAttribute(
      'href',
      '/book/batch-1',
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Reserve Batch Seat' })).not.toBeInTheDocument();
    });
  });

  it('opens the public service status drawer without exposing private infrastructure telemetry', () => {
    const onRefreshStatus = vi.fn();
    renderPage({ onRefreshStatus });

    fireEvent.click(screen.getByRole('button', { name: /service status: operational/i }));

    const drawer = screen.getByRole('dialog', { name: 'Service Status' });
    expect(drawer).toBeInTheDocument();
    expect(drawer).toHaveTextContent('Booking API and public storefront are reachable.');
    expect(drawer).toHaveTextContent(/restricted to authorized administrators/i);

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(onRefreshStatus).toHaveBeenCalledTimes(1);
  });

  it('shows loading, empty, and error retry states clearly', () => {
    const wrap = (overrides: Partial<Parameters<typeof LandingPage>[0]>) => (
      <MotionConfig reducedMotion="user">
        <MemoryRouter>
          <LandingPage
            data={null}
            isLoading={false}
            error={null}
            serviceStatus={OPERATIONAL_STATUS}
            onRetry={vi.fn()}
            onRefreshStatus={vi.fn()}
            {...overrides}
          />
        </MemoryRouter>
      </MotionConfig>
    );

    const { rerender } = render(wrap({ isLoading: true }));
    // Only the hero holds its place, so nothing jumps when the content arrives.
    expect(screen.getByLabelText('Loading featured banner')).toBeInTheDocument();
    expect(screen.queryByLabelText('Loading upcoming batches')).not.toBeInTheDocument();

    const onRetry = vi.fn();
    rerender(wrap({ error: 'Network timeout', onRetry }));
    expect(screen.getByRole('alert')).toHaveTextContent('Network timeout');
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(wrap({ data: { ...FIXTURE_DATA, upcomingBatches: [] } }));
    expect(screen.getByText('No batches match this filter right now.')).toBeInTheDocument();
  });

  it('renders CMS trust badges under the hero, and leads with them when the hero is hidden', () => {
    const badges = ['Malayalam-speaking trek leaders', 'Kerala departures'];
    const { rerender } = renderPage({
      data: { ...FIXTURE_DATA, siteSettings: { ...FIXTURE_DATA.siteSettings, trustBadges: badges } },
    });

    const strip = screen.getByRole('region', { name: 'Why travel with us' });
    expect(strip).toHaveTextContent('Malayalam-speaking trek leaders');
    expect(strip).toHaveTextContent('Kerala departures');
    const main = screen.getByRole('main');
    // Grouped with the hero (one block), so it is not spaced like a full section.
    const heroBlock = main.children[0];
    expect(heroBlock.children[1]).toBe(strip);
    expect(strip.previousElementSibling?.tagName).toBe('SECTION');

    rerender(
      <MotionConfig reducedMotion="user">
        <MemoryRouter>
          <LandingPage
            data={{
              ...FIXTURE_DATA,
              siteSettings: { ...FIXTURE_DATA.siteSettings, trustBadges: badges },
              sections: FIXTURE_DATA.sections.map((section) =>
                section.key === 'hero' ? { ...section, visible: false } : section,
              ),
            }}
            isLoading={false}
            error={null}
            serviceStatus={OPERATIONAL_STATUS}
            onRetry={vi.fn()}
            onRefreshStatus={vi.fn()}
          />
        </MemoryRouter>
      </MotionConfig>,
    );
    expect(screen.getByRole('main').firstElementChild).toBe(
      screen.getByRole('region', { name: 'Why travel with us' }),
    );
  });

  it('hides the trust badge strip when none are configured', () => {
    renderPage();

    expect(screen.queryByRole('region', { name: 'Why travel with us' })).toBeNull();
  });

  it('renders CMS reviews in the reviews section and respects its visibility toggle', () => {
    const reviews = [
      {
        id: 'r1',
        authorName: 'Anjali R.',
        tripTitle: 'Netravathi Peak Trek',
        rating: 5,
        comment: 'Well-paced climb.',
        isVerified: true,
      },
    ];
    const withReviews = {
      ...FIXTURE_DATA,
      reviews,
      sections: [...FIXTURE_DATA.sections, { key: 'reviews' as const, visible: true, order: 4 }],
    };
    const { unmount } = renderPage({ data: withReviews });

    expect(screen.getByRole('heading', { name: 'Traveller Stories' })).toBeInTheDocument();
    expect(screen.getByText('Well-paced climb.')).toBeInTheDocument();
    unmount();

    renderPage({
      data: {
        ...withReviews,
        sections: withReviews.sections.map((section) =>
          section.key === 'reviews' ? { ...section, visible: false } : section,
        ),
      },
    });
    expect(screen.queryByRole('heading', { name: 'Traveller Stories' })).toBeNull();
  });
});
