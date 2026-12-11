import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AdminBatchesSection } from '../src/components/admin/AdminBatchesSection';
import type { AdminBatch, AdminBookingSummary, AdminTrip } from '../src/types/admin';

const TRIP = {
  id: 'trip-1',
  slug: 'netravathi-peak',
  title: 'Netravathi Peak Trek',
  locationSummary: 'Chikmagalur',
  durationLabel: '2D/1N',
  difficulty: 'Moderate',
  shortDescription: null,
  description: null,
  basePriceInr: 2599,
  originalPriceInr: null,
  coverImageUrl: 'https://cdn.example.com/cover.jpg',
  coverImageAlt: 'Cover',
  categoryIds: [],
  isFeatured: false,
  isPublished: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
} as AdminTrip;

const OTHER_TRIP = { ...TRIP, id: 'trip-2', slug: 'kedarkantha', title: 'Kedarkantha Trek' };

const base = {
  totalSeats: 20,
  bookedSeats: 0,
  reservedSeats: 0,
  seatsLeft: 20,
  status: 'OPEN',
  isPublished: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const UPCOMING = {
  ...base,
  id: 'b-up',
  tripId: 'trip-1',
  batchCode: 'UP-1',
  startDate: '2099-03-01',
  endDate: '2099-03-02',
  priceInr: 2599,
  originalPriceInr: null,
} as AdminBatch;

const PAST = {
  ...base,
  id: 'b-past',
  tripId: 'trip-2',
  batchCode: 'PAST-1',
  startDate: '2020-03-01',
  endDate: '2020-03-02',
  priceInr: 8999,
  originalPriceInr: 9999,
  advanceAmountInr: 2000,
  totalSeats: 14,
  vibeBadges: ['Full Moon Batch'],
} as AdminBatch;

function renderSection() {
  render(
    <AdminBatchesSection
      batches={[UPCOMING, PAST]}
      trips={[TRIP, OTHER_TRIP]}
      canManageBatches
      getToken={async () => 'token'}
      onBatchesChange={() => {}}
    />,
  );
}

describe('AdminBatchesSection lifecycle', () => {
  it('defaults to upcoming batches and lists ended ones as COMPLETED under Past', () => {
    renderSection();
    expect(screen.getByRole('tab', { name: /Upcoming \(Active\)/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByText('UP-1')).toBeInTheDocument();
    expect(screen.queryByText('PAST-1')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Past & Completed/ }));
    const row = screen.getByText('PAST-1').closest('tr')!;
    expect(within(row).getByText('COMPLETED')).toBeInTheDocument();
    expect(within(row).queryByText('OPEN')).not.toBeInTheDocument();
    expect(screen.queryByText('UP-1')).not.toBeInTheDocument();
  });

  it('repeats a batch into the new-batch form without dates', () => {
    renderSection();
    fireEvent.click(screen.getByRole('tab', { name: /Past & Completed/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Repeat PAST-1' }));

    expect(screen.getByDisplayValue('Kedarkantha Trek')).toBeInTheDocument();
    expect(screen.getByLabelText('Price ₹')).toHaveValue(8999);
    expect(screen.getByLabelText('Seats')).toHaveValue(14);
    expect(screen.getByLabelText(/Reference \(was\) price/)).toHaveValue(9999);
    expect(screen.getByLabelText(/Advance deposit per seat/)).toHaveValue(2000);
    expect(screen.getByLabelText(/Vibe badges — comma-separated/)).toHaveValue('Full Moon Batch');
    expect(screen.getByLabelText('Start Date')).toHaveValue('');
    expect(screen.getByLabelText('End Date')).toHaveValue('');
    expect(screen.getByLabelText('Batch Code')).toHaveValue('');
  });
});

describe('AdminBatchesSection forest permit progress', () => {
  const booking = (id: string, status: string, seatCount: number, forestPermitTaken: boolean) =>
    ({ id, batchId: 'b-up', status, seatCount, forestPermitTaken }) as unknown as AdminBookingSummary;

  it('counts permit seats on confirmed bookings only for permit treks', () => {
    render(
      <AdminBatchesSection
        batches={[UPCOMING]}
        trips={[{ ...TRIP, requiresPermit: true }]}
        bookings={[
          booking('k1', 'CONFIRMED', 3, true),
          booking('k2', 'CONFIRMED', 1, false),
          booking('k3', 'RESERVED', 5, true),
        ]}
        canManageBatches
        getToken={async () => 'token'}
        onBatchesChange={() => {}}
      />,
    );
    expect(screen.getByText('3/4 Permits Taken')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Forest permits for UP-1' })).toHaveAttribute(
      'aria-valuenow',
      '3',
    );
  });

  it('marks non-permit treks as not required', () => {
    renderSection();
    expect(screen.getAllByText('Not required').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: '+ New Batch' })).toBeInTheDocument();
  });
});
