import { render, screen } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { CheckoutSummaryCard } from '../src/components/checkout/CheckoutSummaryCard';
import { PriceTag } from '../src/components/common/PriceTag';
import { CatalogTripCard } from '../src/components/destinations/CatalogTripCard';
import { TripBatchCard } from '../src/components/landing/TripBatchCard';
import type {
  BatchAvailability,
  TripBatchCardData,
  TripDetail,
  TripSummary,
} from '../src/types/landing';

const TRIP_SUMMARY: TripSummary = {
  id: 'trip-1',
  slug: 'netravathi-peak',
  title: 'Netravathi Peak Trek',
  locationSummary: 'Chikmagalur, Karnataka',
  durationLabel: '2D/1N',
  difficulty: 'Moderate',
  shortDescription: 'Mist-laden shola forest climb.',
  basePriceInr: 2599,
  priceFormatted: '₹2,599',
  originalPriceInr: 3199,
  originalPriceFormatted: '₹3,199',
  coverImageUrl: 'https://cdn.example.com/cover.jpg',
  coverImageAlt: 'Netravathi ridge',
  isFeatured: true,
  categories: [],
  upcomingBatchesCount: 1,
  nextBatchDate: '2026-12-19',
};

const BATCH: BatchAvailability = {
  id: 'batch-1',
  tripId: 'trip-1',
  batchCode: 'Batch #38',
  startDate: '2026-12-19',
  endDate: '2026-12-20',
  priceInr: 2599,
  priceFormatted: '₹2,599',
  originalPriceInr: 2999,
  originalPriceFormatted: '₹2,999',
  totalSeats: 20,
  bookedSeats: 14,
  reservedSeats: 2,
  seatsFilled: 16,
  seatsLeft: 4,
  status: 'OPEN',
};

const TRIP_DETAIL: TripDetail = {
  ...TRIP_SUMMARY,
  description: null,
  galleryImages: [],
  itinerary: [],
  inclusions: [],
  exclusions: [],
  pickupPoints: [],
  batches: [BATCH],
};

const BATCH_CARD: TripBatchCardData = {
  id: 'batch-1',
  tripSlug: 'netravathi-peak',
  batchCode: 'Batch #38',
  title: 'Netravathi Peak Trek',
  locationSummary: 'Chikmagalur',
  durationLabel: '2D/1N',
  priceFormatted: '₹2,599',
  originalPriceFormatted: '₹2,999',
  seatsLeft: 4,
  seatsFilled: 16,
  totalSeats: 20,
  imageUrl: 'https://cdn.example.com/cover.jpg',
  imageAlt: 'Cover',
  categorySlugs: [],
};

function renderInRouter(ui: React.ReactElement) {
  return render(
    <MotionConfig reducedMotion="user">
      <MemoryRouter>{ui}</MemoryRouter>
    </MotionConfig>,
  );
}

describe('<PriceTag>', () => {
  it('renders only the active price without a reference price', () => {
    const { container } = render(<PriceTag price="₹2,599" originalPrice={null} />);

    expect(screen.getByText('₹2,599')).toBeInTheDocument();
    expect(container.querySelector('s')).toBeNull();
  });

  it('strikes through the reference price and labels both for screen readers', () => {
    const { container } = render(<PriceTag price="₹2,599" originalPrice="₹3,199" />);

    const struck = container.querySelector('s');
    expect(struck).toHaveTextContent('Original price ₹3,199');
    expect(screen.getByText('Current price')).toHaveClass('sr-only');
    expect(screen.getByText('₹2,599')).toBeInTheDocument();
  });
});

describe('reference price on public cards', () => {
  it('shows the strikethrough on landing batch cards', () => {
    const { container } = renderInRouter(<TripBatchCard batch={BATCH_CARD} onReserve={() => {}} />);

    expect(container.querySelector('s')).toHaveTextContent('₹2,999');
    expect(screen.getByText('₹2,599')).toBeInTheDocument();
  });

  it('hides the batch pill when batchCode is missing or "??"', () => {
    const { rerender } = renderInRouter(
      <TripBatchCard batch={{ ...BATCH_CARD, batchCode: '??' }} onReserve={() => {}} />,
    );
    expect(screen.queryByText('??')).not.toBeInTheDocument();

    rerender(
      <MotionConfig reducedMotion="user">
        <MemoryRouter>
          <TripBatchCard batch={{ ...BATCH_CARD, batchCode: '' }} onReserve={() => {}} />
        </MemoryRouter>
      </MotionConfig>,
    );
    expect(screen.queryByText('Batch #41')).not.toBeInTheDocument();
  });

  it('shows the strikethrough on destination catalog cards and hides it when absent', () => {
    const { container, rerender } = renderInRouter(<CatalogTripCard trip={TRIP_SUMMARY} />);
    expect(container.querySelector('s')).toHaveTextContent('₹3,199');

    rerender(
      <MotionConfig reducedMotion="user">
        <MemoryRouter>
          <CatalogTripCard
            trip={{ ...TRIP_SUMMARY, originalPriceInr: null, originalPriceFormatted: null }}
          />
        </MemoryRouter>
      </MotionConfig>,
    );
    expect(container.querySelector('s')).toBeNull();
  });
});

describe('reference price at checkout', () => {
  it('shows the struck unit price and savings without changing the payable total', () => {
    const { container } = render(
      <CheckoutSummaryCard trip={TRIP_DETAIL} batch={BATCH} seatCount={2} reservation={null} />,
    );

    expect(container.querySelector('s')).toHaveTextContent('₹2,999');
    expect(screen.getByTestId('checkout-savings')).toHaveTextContent('You save ₹800');
    expect(screen.getByTestId('checkout-total-payable')).toHaveTextContent('₹5,198');
  });

  it('omits savings when the batch has no reference price', () => {
    render(
      <CheckoutSummaryCard
        trip={TRIP_DETAIL}
        batch={{ ...BATCH, originalPriceInr: null, originalPriceFormatted: null }}
        seatCount={2}
        reservation={null}
      />,
    );

    expect(screen.queryByTestId('checkout-savings')).toBeNull();
    expect(screen.getByTestId('checkout-total-payable')).toHaveTextContent('₹5,198');
  });
});
