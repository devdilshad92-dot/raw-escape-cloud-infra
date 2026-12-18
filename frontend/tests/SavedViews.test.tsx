import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { AdminBookingsSection } from '../src/components/admin/AdminBookingsSection';
import { savedViewsStorageKey } from '../src/utils/savedBookingViews';
import type { AdminBatch, AdminBookingSummary, AdminTrip } from '../src/types/admin';

const TRIPS = [
  { id: 'trip-1', slug: 'netravathi', title: 'Netravathi Peak', isPublished: true },
] as unknown as AdminTrip[];

const BATCHES = [
  {
    id: 'batch-1',
    tripId: 'trip-1',
    batchCode: 'NETRA-01',
    startDate: '2099-03-01',
    endDate: '2099-03-03',
    priceInr: 2500,
    totalSeats: 20,
    bookedSeats: 1,
    reservedSeats: 0,
    status: 'OPEN',
  },
] as unknown as AdminBatch[];

const BOOKINGS: AdminBookingSummary[] = [
  {
    id: 'bk-1',
    publicReference: 'RE-SAFE',
    batchId: 'batch-1',
    status: 'CONFIRMED',
    seatCount: 1,
    totalAmountInr: 2500,
    leadName: 'Secret Person',
    leadEmail: 'secret@example.com',
    leadPhone: '+919999988888',
    pickupPoint: null,
    reservedUntil: null,
    confirmedAt: '2026-01-01T00:00:00Z',
    createdAt: '2026-01-01T00:00:00Z',
  },
];

describe('Saved booking views', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('saves filters under per-admin key, renames/deletes, and NEVER stores search text', () => {
    render(
      <AdminBookingsSection
        adminId="admin-42"
        bookings={BOOKINGS}
        batches={BATCHES}
        trips={TRIPS}
        canUpdateStatus
        canInitiateRefund={false}
        getToken={async () => 'tok'}
        onBookingsChange={() => {}}
      />,
    );

    // Enter search text (PII) AND a status filter
    fireEvent.change(screen.getByLabelText('Search bookings'), {
      target: { value: 'Secret Person +919999988888' },
    });
    fireEvent.change(screen.getByLabelText('Filter bookings by status'), {
      target: { value: 'CONFIRMED' },
    });

    fireEvent.click(screen.getByRole('button', { name: '+ Save current view' }));
    fireEvent.change(screen.getByLabelText('Saved view name'), {
      target: { value: 'Confirmed Only' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save view' }));

    const key = savedViewsStorageKey('admin-42');
    const raw = window.localStorage.getItem(key);
    expect(raw).not.toBeNull();
    expect(raw).toContain('Confirmed Only');
    expect(raw).toContain('CONFIRMED');
    // Search text MUST NEVER be stored in localStorage
    expect(raw).not.toContain('Secret Person');
    expect(raw).not.toContain('9999988888');
    expect(raw).not.toContain('search');

    // Rename
    fireEvent.click(screen.getByRole('button', { name: 'Rename Confirmed Only' }));
    fireEvent.change(screen.getByLabelText('Rename saved view'), {
      target: { value: 'Paid Roster' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save view name' }));
    expect(screen.getByRole('button', { name: 'Paid Roster' })).toBeInTheDocument();

    // Delete
    fireEvent.click(screen.getByRole('button', { name: 'Delete Paid Roster' }));
    expect(screen.queryByRole('button', { name: 'Paid Roster' })).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(key) ?? '[]')).toEqual([]);
  });
});
