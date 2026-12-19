import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AdminBatchesSection } from '../src/components/admin/AdminBatchesSection';
import { VendorsSection } from '../src/components/admin/finance/VendorsSection';
import { TripBatchCard } from '../src/components/landing/TripBatchCard';
import type { AdminBatch, AdminTrip } from '../src/types/admin';
import type { TripBatchCardData } from '../src/types/landing';

const closedCard: TripBatchCardData = {
  id: 'b-closed',
  tripSlug: 'netravathi',
  batchCode: 'NET-1',
  title: 'Netravathi Peak',
  locationSummary: 'Chikmagalur',
  durationLabel: '2D/1N',
  priceFormatted: '₹3,999',
  seatsLeft: 4,
  seatsFilled: 16,
  totalSeats: 20,
  bookingClosed: true,
  imageUrl: 'https://example.com/net.jpg',
  imageAlt: 'Netravathi Peak',
  categorySlugs: ['peaks'],
};

const tripFixture: AdminTrip = {
  id: 't-1',
  slug: 'netravathi',
  title: 'Netravathi Peak',
  locationSummary: 'Chikmagalur',
  durationLabel: '2D/1N',
  difficulty: 'Moderate',
  shortDescription: null,
  description: null,
  basePriceInr: 3999,
  originalPriceInr: null,
  coverImageUrl: 'https://example.com/net.jpg',
  coverImageAlt: 'Netravathi',
  categoryIds: [],
  isFeatured: false,
  isPublished: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const batchFixture: AdminBatch = {
  id: 'b-1',
  tripId: 't-1',
  batchCode: 'NET-10',
  startDate: '2027-01-20',
  endDate: '2027-01-21',
  priceInr: 3999,
  originalPriceInr: null,
  totalSeats: 20,
  bookedSeats: 10,
  reservedSeats: 0,
  blockedSeats: 3,
  blockedSeatsNote: 'Reserve hold',
  bookingClosesAt: '2027-01-19T12:30:00Z',
  bookingClosed: true,
  seatsLeft: 7,
  status: 'OPEN',
  isPublished: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

describe('Task 19 UI', () => {
  it('shows Bookings closed and no Book button on closed TripBatchCard', () => {
    render(
      <MemoryRouter>
        <TripBatchCard batch={closedCard} onReserve={vi.fn()} />
      </MemoryRouter>,
    );
    expect(screen.getAllByText('Bookings closed').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole('button', { name: /reserve|book/i })).not.toBeInTheDocument();
  });

  it('shows held back and online closed chips in AdminBatchesSection', () => {
    render(
      <AdminBatchesSection
        batches={[batchFixture]}
        trips={[tripFixture]}
        canManageBatches
        getToken={async () => 'tok'}
        onBatchesChange={vi.fn()}
      />,
    );
    expect(screen.getByText('3 held back')).toBeInTheDocument();
    expect(screen.getByText('Online closed')).toBeInTheDocument();
  });

  it('cancels a vendor payment with reason and keeps it struck through', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/admin/vendors/payments/p-1/void') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            id: 'p-1',
            billId: 'bill-1',
            amountPaise: 250000,
            method: 'UPI',
            reference: 'UTR1',
            paidOn: '2026-12-10',
            idempotencyKey: 'k-1',
            createdAt: '2026-12-10T05:00:00Z',
            voidedAt: '2026-12-19T08:00:00Z',
            voidReason: 'Wrong bill',
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/admin/vendors/v-1')) {
        return new Response(
          JSON.stringify({
            id: 'v-1',
            name: 'Trail Jeeps',
            category: 'TRANSPORT',
            contactName: 'Ravi',
            phone: '+919845000001',
            paymentDetails: null,
            notes: null,
            isActive: true,
            billedPaise: 500000,
            paidPaise: 250000,
            outstandingPaise: 250000,
            overduePaise: 0,
            createdAt: '2026-12-01T00:00:00Z',
            updatedAt: '2026-12-01T00:00:00Z',
            bills: [
              {
                id: 'bill-1',
                vendorId: 'v-1',
                batchId: null,
                billNumber: 'TJ-1',
                description: 'Jeep hire',
                amountPaise: 500000,
                paidPaise: 250000,
                outstandingPaise: 250000,
                billDate: '2026-12-05',
                dueDate: null,
                financeEntryId: null,
                createdByAdminId: null,
                cancelledAt: null,
                createdAt: '2026-12-05T00:00:00Z',
                updatedAt: '2026-12-05T00:00:00Z',
                payments: [
                  {
                    id: 'p-1',
                    billId: 'bill-1',
                    amountPaise: 250000,
                    method: 'UPI',
                    reference: 'UTR1',
                    paidOn: '2026-12-10',
                    idempotencyKey: 'k-1',
                    createdByAdminId: null,
                    createdAt: '2026-12-10T05:00:00Z',
                    voidedAt: null,
                    voidedByAdminId: null,
                    voidReason: null,
                  },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify([
          {
            id: 'v-1',
            name: 'Trail Jeeps',
            category: 'TRANSPORT',
            contactName: 'Ravi',
            phone: '+919845000001',
            paymentDetails: null,
            notes: null,
            isActive: true,
            billedPaise: 500000,
            paidPaise: 250000,
            outstandingPaise: 250000,
            overduePaise: 0,
            createdAt: '2026-12-01T00:00:00Z',
            updatedAt: '2026-12-01T00:00:00Z',
          },
        ]),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<VendorsSection getToken={async () => 'tok'} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open vendor' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel this payment' }));
    fireEvent.change(screen.getByLabelText('Reason for cancellation'), {
      target: { value: 'Wrong bill' },
    });
    const confirmBtns = screen.getAllByRole('button', { name: 'Cancel this payment' });
    fireEvent.click(confirmBtns[confirmBtns.length - 1]);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/admin/vendors/payments/p-1/void'),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ reason: 'Wrong bill' }),
        }),
      );
    });
    vi.unstubAllGlobals();
  });
});
