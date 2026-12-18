import { fireEvent, render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import { BatchCalendar } from '../src/components/admin/BatchCalendar';
import type { AdminBatch, AdminTrip } from '../src/types/admin';

vi.mock('../src/utils/batchLifecycle', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../src/utils/batchLifecycle')>();
  return { ...mod, todayIst: () => '2026-12-30' };
});

const TRIPS = [
  { id: 't1', title: 'Netravathi Peak' },
] as unknown as AdminTrip[];

const MULTI_DAY_BATCH = {
  id: 'b1',
  tripId: 't1',
  batchCode: 'NV-NYE',
  startDate: '2026-12-30',
  endDate: '2027-01-02',
  priceInr: 3000,
  totalSeats: 10,
  bookedSeats: 10,
  reservedSeats: 0,
  status: 'FULL',
  coordinatorAdminId: null,
} as unknown as AdminBatch;

describe('BatchCalendar', () => {
  it('spans multi-day batches across a month boundary and opens departure on click', () => {
    const onOpenDeparture = vi.fn();
    render(
      <BatchCalendar
        batches={[MULTI_DAY_BATCH]}
        trips={TRIPS}
        onOpenDeparture={onOpenDeparture}
      />,
    );

    const grid = screen.getByTestId('batch-calendar-grid');
    expect(screen.getByText(/December 2026/i)).toBeInTheDocument();

    const dec31 = grid.querySelector('[data-date="2026-12-31"]') as HTMLElement;
    expect(within(dec31).getByText('Netravathi Peak')).toBeInTheDocument();
    expect(within(dec31).getByText('SOLD OUT')).toBeInTheDocument();
    expect(within(dec31).getByText('No leader')).toBeInTheDocument();

    fireEvent.click(within(dec31).getByRole('button', { name: /Netravathi Peak/i }));
    expect(onOpenDeparture).toHaveBeenCalledWith('b1');

    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getByText(/January 2027/i)).toBeInTheDocument();
    const jan2 = grid.querySelector('[data-date="2027-01-02"]') as HTMLElement;
    expect(within(jan2).getByText('Netravathi Peak')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(screen.getByText(/December 2026/i)).toBeInTheDocument();
  });
});
