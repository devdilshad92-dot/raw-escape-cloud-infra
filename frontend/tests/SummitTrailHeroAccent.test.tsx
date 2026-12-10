import { render, screen } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { beforeEach, describe, expect, it } from 'vitest';
import { ExpeditionPreloader, resetExpeditionPreloaderForTests } from '../src/components/ExpeditionPreloader';
import { SummitTrailHeroAccent } from '../src/components/SummitTrailHeroAccent';

describe('SummitTrailHeroAccent', () => {
  it('renders seamless hero-horizon mountain topography with waypoint labels', () => {
    render(<SummitTrailHeroAccent variant="hero-horizon" />);
    const el = screen.getByTestId('summit-trail-hero-accent');
    expect(el).toHaveAttribute('aria-hidden', 'true');
    expect(el).toHaveAttribute('data-variant', 'hero-horizon');
    expect(el.className).toContain('overflow-hidden');
    expect(el.className).not.toContain('border');
    expect(el.className).not.toContain('rounded-2xl');
    expect(el.querySelector('svg')).not.toBeNull();
    expect(el.textContent).toContain('BASE CAMP');
    expect(el.textContent).toContain('CLOUD RIDGE');
    expect(el.textContent).toContain('SUMMIT');
  });

  it('respects prefers-reduced-motion via MotionConfig without crashing', () => {
    render(
      <MotionConfig reducedMotion="always">
        <SummitTrailHeroAccent />
      </MotionConfig>,
    );
    expect(screen.getByTestId('summit-trail-hero-accent')).toBeInTheDocument();
  });
});

describe('ExpeditionPreloader', () => {
  beforeEach(() => {
    resetExpeditionPreloaderForTests();
  });

  it('renders on initial load/refresh and skips subsequent SPA re-mounts', () => {
    const { unmount } = render(<ExpeditionPreloader />);
    expect(screen.getByTestId('expedition-preloader')).toBeInTheDocument();
    unmount();

    render(<ExpeditionPreloader />);
    expect(screen.queryByTestId('expedition-preloader')).not.toBeInTheDocument();
  });

  it('skips rendering when reduced motion is enabled', () => {
    render(
      <MotionConfig reducedMotion="always">
        <ExpeditionPreloader />
      </MotionConfig>,
    );
    expect(screen.queryByTestId('expedition-preloader')).not.toBeInTheDocument();
  });
});
