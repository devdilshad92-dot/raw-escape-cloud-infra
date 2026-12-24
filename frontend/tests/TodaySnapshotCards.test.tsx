import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TodaySnapshotCards } from '../src/components/admin/TodaySnapshotCards';
import type { TodaySnapshot } from '../src/types/insights';

const DATA: TodaySnapshot = {
  date: '2026-12-24',
  confirmedBookings: 1,
  confirmedSeats: 220,
  occupancyDays: 30,
  departures: 2,
  bookedSeats: 230,
  capacity: 460,
  balanceDueInr: 308000,
  bookingsOwing: 1,
  groups: { openEnquiries: 3, people: 510, quotesWaiting: 1, quotesValueInr: 616000 },
  money: {
    collectedTodayPaise: 30800000,
    refundedTodayPaise: 800000,
    collectedMonthPaise: 50000000,
    refundedMonthPaise: 800000,
  },
};
const getToken = async () => 'token';
const reply = (data: TodaySnapshot) => new Response(JSON.stringify(data), { status: 200 });

afterEach(() => vi.restoreAllMocks());

describe('TodaySnapshotCards', () => {
  it('shows money after refunds, real occupancy and the group pipeline', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => reply(DATA));
    render(<TodaySnapshotCards getToken={getToken} />);
    expect(await screen.findByRole('article', { name: 'Confirmed today' })).toHaveTextContent(
      '1 booking220 travellers',
    );
    const money = screen.getByRole('article', { name: 'Received today' });
    expect(money).toHaveTextContent('₹3,00,000');
    expect(money).toHaveTextContent('This month ₹4,92,000, after ₹8,000 refunds');
    expect(money).toHaveTextContent('₹3,08,000 still due from 1 booking');
    expect(screen.getByRole('article', { name: /Seats sold/ })).toHaveTextContent('50%');
    expect(screen.getByRole('article', { name: /groups/ })).toHaveTextContent('510 people asked about');
  });

  it('keeps received money out of the operations view', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => reply({ ...DATA, money: null }));
    render(<TodaySnapshotCards getToken={getToken} />);
    expect(await screen.findByRole('article', { name: 'Balance to collect' })).toBeInTheDocument();
    expect(screen.queryByText(/Received today|This month/)).not.toBeInTheDocument();
  });

  it('explains a failed load and tries again', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(async () => new Response('{}', { status: 500 }));
    render(<TodaySnapshotCards getToken={getToken} />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    fetchSpy.mockImplementation(async () => reply(DATA));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('1 booking')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
