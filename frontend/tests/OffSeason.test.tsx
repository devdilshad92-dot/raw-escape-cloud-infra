import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CatalogTripCard } from '../src/components/destinations/CatalogTripCard';
import { SeasonClosedNotice } from '../src/components/destinations/SeasonClosedNotice';
import { TrekActionBar } from '../src/components/destinations/TrekActionBar';
import { submitLead } from '../src/services/landingApi';
import type { TripSummary } from '../src/types/landing';

vi.mock('../src/services/landingApi', () => ({ submitLead: vi.fn() }));

const TRIP: TripSummary = {
  id: 't1',
  slug: 'kedarkantha',
  title: 'Kedarkantha Trek',
  locationSummary: 'Uttarakhand',
  durationLabel: '6 days',
  difficulty: 'Moderate',
  shortDescription: null,
  basePriceInr: 9999,
  priceFormatted: '₹9,999',
  coverImageUrl: 'https://example.com/k.jpg',
  coverImageAlt: 'Snowy ridge',
  isFeatured: false,
  categories: [],
  upcomingBatchesCount: 2,
  nextBatchDate: null,
};

describe('Off-season trek controls', () => {
  afterEach(() => vi.clearAllMocks());

  it('records a SEASON_NOTIFY lead from the closed-season banner', async () => {
    vi.mocked(submitLead).mockResolvedValue(undefined);
    render(
      <SeasonClosedNotice
        tripSlug="kedarkantha"
        tripTitle="Kedarkantha Trek"
        reopensLabel="Reopens October 2027"
        seasonalNotice="Heavy snow closes the trail."
      />,
    );
    expect(screen.getByText('Reopens October 2027')).toBeInTheDocument();
    expect(screen.getByText('Heavy snow closes the trail.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Asha Menon' } });
    fireEvent.change(screen.getByLabelText('WhatsApp number'), { target: { value: '9845012345' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Notify Me When Season Opens/ }));
    });

    expect(submitLead).toHaveBeenCalledWith(
      expect.objectContaining({ interestedTripSlug: 'kedarkantha', sourceChannel: 'SEASON_NOTIFY' }),
    );
    expect(screen.getByRole('status')).toHaveTextContent(/on the list/);
  });

  it('turns the sticky bar action into Notify Me', () => {
    render(
      <MemoryRouter>
        <TrekActionBar contextLabel="Reopens October 2027" price="₹9,999" action={{ kind: 'notify' }} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Notify Me' })).toHaveAttribute('href', '#season-notify');
    expect(screen.queryByRole('link', { name: 'Book Now' })).not.toBeInTheDocument();
  });

  it('badges closed treks on catalog cards instead of open batch counts', () => {
    const { rerender } = render(
      <MemoryRouter>
        <CatalogTripCard
          trip={{ ...TRIP, availabilityStatus: 'SEASONALLY_CLOSED', reopensLabel: 'Reopens October 2027' }}
        />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('season-closed-badge')).toHaveTextContent('Reopens October 2027');
    expect(screen.queryByText('2 open batches')).not.toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <CatalogTripCard trip={{ ...TRIP, availabilityStatus: 'ACTIVE' }} />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('season-closed-badge')).not.toBeInTheDocument();
    expect(screen.getByText('2 open batches')).toBeInTheDocument();
  });
});
