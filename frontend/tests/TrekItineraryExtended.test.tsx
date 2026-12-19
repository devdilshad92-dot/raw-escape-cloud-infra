import { render, screen } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { describe, expect, it } from 'vitest';
import { TrekItinerary } from '../src/components/destinations/TrekItinerary';
import { TrekQuickFacts } from '../src/components/destinations/TrekQuickFacts';
import type { TripDetail } from '../src/types/landing';
import { buildTrekFacts } from '../src/utils/trekFacts';

const BASE_TRIP: TripDetail = {
  id: 'trip-1',
  slug: 'test-trek',
  title: 'Test Trek',
  locationSummary: 'Test Region',
  durationLabel: '2D/1N',
  difficulty: 'Moderate',
  shortDescription: null,
  description: null,
  basePriceInr: 3000,
  priceFormatted: '₹3,000',
  coverImageUrl: 'https://example.com/a.jpg',
  coverImageAlt: 'Alt',
  isFeatured: false,
  categories: [],
  upcomingBatchesCount: 0,
  nextBatchDate: null,
  galleryImages: [],
  itinerary: [
    {
      day: 1,
      title: 'Approach',
      description: 'Walk to camp.',
      altitudeFt: 6500,
      start: { name: 'Trailhead', elevationM: 1200 },
      end: { name: 'Camp One', elevationM: 1980 },
      highestPoint: { name: 'Ridge Point', elevationM: 2050 },
      durationHours: 4.5,
      terrain: ['Forest', 'Rocky'],
      transport: ['Jeep'],
      notes: 'Carry extra water.',
    },
  ],
  dietOptions: ['Veg', 'Jain'],
  bestSeasons: ['Winter', 'Spring'],
  inclusions: [],
  exclusions: [],
  pickupPoints: [],
  batches: [],
};

describe('Public trek page extended itinerary & quick facts', () => {
  it('shows start to end, highest point, duration, terrain, transport and notes when present', () => {
    render(
      <MotionConfig reducedMotion="always">
        <TrekItinerary itinerary={BASE_TRIP.itinerary} />
      </MotionConfig>,
    );
    expect(screen.getByText('Trailhead (1,200 m) → Camp One (1,980 m)')).toBeInTheDocument();
    expect(screen.getByText('Ridge Point (2,050 m)')).toBeInTheDocument();
    expect(screen.getByText('4.5 hrs')).toBeInTheDocument();
    expect(screen.getByText('Forest')).toBeInTheDocument();
    expect(screen.getByText('Rocky')).toBeInTheDocument();
    expect(screen.getByText('Jeep')).toBeInTheDocument();
    expect(screen.getByText('Carry extra water.')).toBeInTheDocument();
  });

  it('includes food options and best seasons in quick facts only when present', () => {
    const facts = buildTrekFacts(BASE_TRIP, BASE_TRIP.priceFormatted);
    render(<TrekQuickFacts facts={facts} />);
    expect(screen.getByText('Food options')).toBeInTheDocument();
    expect(screen.getByText('Veg, Jain')).toBeInTheDocument();
    expect(screen.getByText('Best seasons')).toBeInTheDocument();
    expect(screen.getByText('Winter, Spring')).toBeInTheDocument();

    const emptyFacts = buildTrekFacts(
      { ...BASE_TRIP, dietOptions: [], bestSeasons: [] },
      BASE_TRIP.priceFormatted,
    );
    expect(emptyFacts.some((f) => f.key === 'diet' || f.key === 'seasons')).toBe(false);
  });
});
