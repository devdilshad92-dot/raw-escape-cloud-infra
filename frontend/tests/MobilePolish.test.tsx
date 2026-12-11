import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { SnapCarousel } from '../src/components/common/SnapCarousel';
import { FilterDrawer } from '../src/components/destinations/FilterDrawer';
import { HeroCarousel } from '../src/components/landing/HeroCarousel';
import type { HeroSlide } from '../src/types/landing';

const SLIDE: HeroSlide = {
  id: 's1',
  imageUrl: 'https://cdn.example.com/s1.jpg',
  imageAlt: 'Ridge',
  badgeText: '',
  headline: 'Walk above the clouds',
  subheadline: '',
  primaryCtaLabel: '',
  primaryCtaHref: '',
  secondaryCtaLabel: '',
  secondaryCtaHref: '',
};

describe('mobile-first polish', () => {
  it('peeks the next card on phones with centred snapping', () => {
    render(
      <SnapCarousel label="Stories" testId="stories">
        <p>One</p>
        <p>Two</p>
      </SnapCarousel>,
    );
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveClass('basis-[84vw]', 'snap-center', 'sm:snap-start');
  });

  it('gives the hero a full-bleed 72svh frame on phones', () => {
    render(
      <MemoryRouter>
        <HeroCarousel slides={[SLIDE]} autoplayMs={0} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('hero-carousel')).toHaveClass('min-h-[72svh]', 'sm:min-h-[420px]');
  });

  it('opens filters as a rounded bottom sheet below the md breakpoint', () => {
    render(
      <FilterDrawer
        isOpen
        filters={{ difficulty: 'all', durationRange: 'all' }}
        difficulties={['Easy']}
        onApply={vi.fn()}
        onReset={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('dialog')).toHaveClass('rounded-t-3xl', 'md:rounded-none', 'max-h-[88dvh]');
  });
});
