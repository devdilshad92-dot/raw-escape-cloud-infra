import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { HeroCarousel } from '../src/components/landing/HeroCarousel';
import { TrekGallery } from '../src/components/destinations/TrekGallery';
import { ReviewsSection } from '../src/components/landing/ReviewsSection';
import { TripBatchCard } from '../src/components/landing/TripBatchCard';
import { MotionReveal } from '../src/components/motion/MotionReveal';
import { setMotionPreset } from '../src/hooks/useMotionPreset';
import type { BatchDiscovery, HeroSlide, Review, TripBatchCardData } from '../src/types/landing';

function slide(id: string, headline: string): HeroSlide {
  return {
    id,
    imageUrl: `https://cdn.example.com/${id}.jpg`,
    imageAlt: `${headline} photo`,
    badgeText: '',
    headline,
    subheadline: '',
    primaryCtaLabel: 'Book',
    primaryCtaHref: `/destinations/${id}`,
    secondaryCtaLabel: '',
    secondaryCtaHref: '',
  };
}

const SLIDES = [slide('a', 'Slide Alpha'), slide('b', 'Slide Bravo'), slide('c', 'Slide Charlie')];

function renderHero(autoplayMs = 5000) {
  return render(
    <MemoryRouter>
      <HeroCarousel slides={SLIDES} autoplayMs={autoplayMs} />
    </MemoryRouter>,
  );
}

const activeHeading = () => screen.getByRole('heading', { level: 1 });

afterEach(() => {
  act(() => setMotionPreset('CINEMATIC'));
});

describe('HeroCarousel', () => {
  it('switches slides with the arrows and dots and keeps one h1', () => {
    renderHero();
    expect(activeHeading()).toHaveTextContent('Slide Alpha');

    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }));
    expect(activeHeading()).toHaveTextContent('Slide Bravo');
    expect(screen.getByTestId('hero-slide-1')).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('hero-slide-0')).toHaveAttribute('aria-hidden', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Previous slide' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous slide' }));
    expect(activeHeading()).toHaveTextContent('Slide Charlie');

    fireEvent.click(screen.getByRole('button', { name: 'Go to slide 1' }));
    expect(activeHeading()).toHaveTextContent('Slide Alpha');
    expect(screen.getByRole('button', { name: 'Go to slide 1' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('advances when the progress bar finishes and supports arrow keys', () => {
    renderHero(4000);
    const progress = screen.getByTestId('hero-progress');
    expect(progress).toHaveStyle({ animationDuration: '4000ms' });
    fireEvent.animationEnd(progress);
    expect(activeHeading()).toHaveTextContent('Slide Bravo');

    fireEvent.keyDown(screen.getByTestId('hero-carousel'), { key: 'ArrowRight' });
    expect(activeHeading()).toHaveTextContent('Slide Charlie');
    fireEvent.keyDown(screen.getByTestId('hero-carousel'), { key: 'ArrowRight' });
    expect(activeHeading()).toHaveTextContent('Slide Alpha');
  });

  it('pauses on hover and from the pause button', () => {
    renderHero();
    const carousel = screen.getByTestId('hero-carousel');
    fireEvent.mouseEnter(carousel);
    expect(screen.getByTestId('hero-progress')).toHaveStyle({ animationPlayState: 'paused' });
    fireEvent.mouseLeave(carousel);
    expect(screen.getByTestId('hero-progress')).toHaveStyle({ animationPlayState: 'running' });

    fireEvent.click(screen.getByRole('button', { name: 'Pause slideshow' }));
    expect(screen.getByRole('button', { name: 'Play slideshow' })).toBeInTheDocument();
  });

  it('does not autoplay with the NONE preset or a zero duration', () => {
    act(() => setMotionPreset('NONE'));
    const { unmount } = renderHero();
    const progress = screen.getByTestId('hero-progress');
    fireEvent.animationEnd(progress);
    expect(activeHeading()).toHaveTextContent('Slide Alpha');
    unmount();

    act(() => setMotionPreset('CINEMATIC'));
    renderHero(0);
    fireEvent.animationEnd(screen.getByTestId('hero-progress'));
    expect(activeHeading()).toHaveTextContent('Slide Alpha');
  });

  it('hides the controls for a single slide', () => {
    render(
      <MemoryRouter>
        <HeroCarousel slides={[SLIDES[0]]} autoplayMs={5000} />
      </MemoryRouter>,
    );
    expect(activeHeading()).toHaveTextContent('Slide Alpha');
    expect(screen.queryByRole('button', { name: 'Next slide' })).not.toBeInTheDocument();
  });
});

describe('motion preset', () => {
  it('mirrors the preset onto <html> and drops reveal classes for NONE', () => {
    act(() => setMotionPreset('SUBTLE'));
    expect(document.documentElement.dataset.motion).toBe('subtle');
    const { container, rerender } = render(<MotionReveal>Hello</MotionReveal>);
    expect(container.querySelector('.motion-reveal')).not.toBeNull();

    act(() => setMotionPreset('NONE'));
    rerender(<MotionReveal>Hello</MotionReveal>);
    expect(document.documentElement.dataset.motion).toBe('none');
    expect(container.querySelector('.motion-reveal')).toBeNull();
    expect(screen.getByText('Hello')).toBeInTheDocument();
  });

  it('falls back to CINEMATIC for unknown values', () => {
    act(() => setMotionPreset('WILD' as never));
    expect(document.documentElement.dataset.motion).toBe('cinematic');
  });
});

describe('TrekGallery', () => {
  const PHOTOS = [
    { url: 'https://cdn.example.com/1.jpg', alt: 'Summit ridge' },
    { url: 'https://cdn.example.com/2.jpg', alt: 'Forest trail' },
    { url: 'https://cdn.example.com/3.jpg', alt: 'Campfire' },
  ];

  it('steps through photos with buttons, thumbnails and arrow keys', () => {
    render(<TrekGallery photos={PHOTOS} tripTitle="Netravathi" />);
    const counter = screen.getByTestId('gallery-counter');
    expect(counter).toHaveTextContent('1 / 3');

    fireEvent.click(screen.getByRole('button', { name: 'Next photo' }));
    expect(counter).toHaveTextContent('2 / 3');

    fireEvent.click(screen.getByRole('button', { name: 'View gallery image 3: Campfire' }));
    expect(counter).toHaveTextContent('3 / 3');
    expect(screen.getByRole('button', { name: 'View gallery image 3: Campfire' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Next photo' }));
    expect(counter).toHaveTextContent('1 / 3');

    fireEvent.keyDown(screen.getByTestId('trek-gallery'), { key: 'ArrowLeft' });
    expect(counter).toHaveTextContent('3 / 3');
  });

  it('opens a lightbox that navigates and closes on Escape', async () => {
    render(<TrekGallery photos={PHOTOS} tripTitle="Netravathi" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open fullscreen photo viewer' }));
    const lightbox = screen.getByTestId('gallery-lightbox');
    expect(within(lightbox).getByRole('img', { name: 'Summit ridge' })).toBeInTheDocument();

    fireEvent.keyDown(lightbox, { key: 'ArrowRight' });
    expect(within(lightbox).getByRole('img', { name: 'Forest trail' })).toBeInTheDocument();

    fireEvent.keyDown(lightbox, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('gallery-lightbox')).not.toBeInTheDocument());
    expect(screen.getByTestId('gallery-counter')).toHaveTextContent('2 / 3');
  });
});

describe('CMS layouts and scarcity badge', () => {
  const REVIEWS: Review[] = [
    {
      id: 'r1',
      authorName: 'Anu',
      tripTitle: 'Netravathi',
      rating: 5,
      comment: 'Great',
      isVerified: true,
    },
    {
      id: 'r2',
      authorName: 'Ravi',
      tripTitle: 'Wayanad',
      rating: 4,
      comment: 'Lovely',
      isVerified: false,
    },
  ];

  it('renders stories as a carousel or grid from the layout setting', () => {
    const { rerender } = render(<ReviewsSection reviews={REVIEWS} layout="CAROUSEL" />);
    expect(screen.getByTestId('stories-carousel')).toBeInTheDocument();
    expect(screen.queryByTestId('stories-grid')).not.toBeInTheDocument();

    rerender(<ReviewsSection reviews={REVIEWS} layout="GRID" />);
    expect(screen.getByTestId('stories-grid')).toBeInTheDocument();
    expect(screen.queryByTestId('stories-carousel')).not.toBeInTheDocument();
  });

  const CARD: TripBatchCardData = {
    id: 'batch-1',
    tripSlug: 'netravathi-peak',
    batchCode: 'Batch #38',
    title: 'Netravathi Peak Trek',
    locationSummary: 'Chikmagalur',
    durationLabel: '2D/1N',
    priceFormatted: '₹2,599',
    seatsLeft: 3,
    seatsFilled: 17,
    totalSeats: 20,
    imageUrl: 'https://cdn.example.com/cover.jpg',
    imageAlt: 'Cover',
    categorySlugs: [],
  };

  function discovery(patch: Partial<BatchDiscovery>): BatchDiscovery {
    return {
      showMonthFilter: true,
      showRegionFilter: true,
      showDifficultyFilter: true,
      showCategoryPills: true,
      showFreshnessBadge: true,
      monthFilterLabel: 'Month',
      regionFilterLabel: 'Region',
      difficultyFilterLabel: 'Difficulty',
      anyOptionLabel: 'Any',
      freshnessLabel: 'Batches updated',
      datePillLimit: 0,
      primaryCtaLabel: 'Reserve',
      whatsappCtaEnabled: false,
      whatsappCtaLabel: 'WhatsApp',
      fillingFastSeats: 5,
      fillingFastLabel: 'Almost Gone',
      ...patch,
    };
  }

  it('opens the trek itinerary from anywhere on the card, keeping its buttons separate', () => {
    let reserved = 0;
    render(
      <MemoryRouter>
        <TripBatchCard batch={CARD} onReserve={() => (reserved += 1)} discovery={discovery({})} />
      </MemoryRouter>,
    );
    const link = screen.getByTestId('batch-card-link');
    expect(link).toHaveAttribute('href', `/destinations/${CARD.tripSlug}#itinerary`);
    // The link's ::after covers the card; footer controls sit above it.
    expect(link).toHaveClass('after:absolute', 'after:inset-0');
    const reserve = screen.getByRole('button', { name: 'Reserve' });
    expect(reserve.closest('footer')).toHaveClass('relative', 'z-10');
    fireEvent.click(reserve);
    expect(reserved).toBe(1);
  });

  it('shows the CMS scarcity badge only at or below the threshold', () => {
    const { rerender } = render(
      <MemoryRouter>
        <TripBatchCard batch={CARD} onReserve={() => {}} discovery={discovery({})} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('filling-fast-badge')).toHaveTextContent('Almost Gone');

    rerender(
      <MemoryRouter>
        <TripBatchCard
          batch={CARD}
          onReserve={() => {}}
          discovery={discovery({ fillingFastSeats: 2 })}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('filling-fast-badge')).not.toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <TripBatchCard
          batch={CARD}
          onReserve={() => {}}
          discovery={discovery({ fillingFastSeats: 0 })}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('filling-fast-badge')).not.toBeInTheDocument();
  });
});

it('defers hidden photos and keeps manual navigation on data saver', () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'connection');
  Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } });
  try {
    renderHero();
    fireEvent.load(screen.getByAltText('Slide Alpha photo'));
    expect(screen.getByAltText('Slide Bravo photo')).not.toHaveAttribute('src');
    expect(screen.queryByRole('button', { name: 'Pause slideshow' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }));
    expect(screen.getByAltText('Slide Bravo photo')).toHaveAttribute('src', SLIDES[1].imageUrl);
  } finally {
    if (descriptor) Object.defineProperty(navigator, 'connection', descriptor);
    else Reflect.deleteProperty(navigator, 'connection');
  }
});
