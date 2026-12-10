import { render, screen } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { describe, expect, it } from 'vitest';
import { SummitTrailHeroAccent } from '../src/components/SummitTrailHeroAccent';

describe('SummitTrailHeroAccent', () => {
  it('renders decorative mountain ridge and trail with overflow protection', () => {
    render(<SummitTrailHeroAccent />);
    const el = screen.getByTestId('summit-trail-hero-accent');
    expect(el).toHaveAttribute('aria-hidden', 'true');
    expect(el.className).toContain('overflow-hidden');
    expect(el.querySelector('svg')).not.toBeNull();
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

