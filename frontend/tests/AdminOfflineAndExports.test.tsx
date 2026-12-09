import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { AdminBookingsSection } from '../src/components/admin/AdminBookingsSection';
import type { AdminBatch, AdminBookingSummary, AdminTrip } from '../src/types/admin';
import * as downloadUtils from '../src/utils/download';

const SAMPLE_TRIPS: AdminTrip[] = [
  {
    id: 'trip-1',
    slug: 'kedarkantha',
    title: 'Kedarkantha Winter Trek',
    locationSummary: 'Sankri',
    durationLabel: '6D/5N',
    difficulty: 'Moderate',
    shortDescription: null,
    description: null,
    basePriceInr: 5000,
    originalPriceInr: null,
    coverImageUrl: 'https://example.com/kk.jpg',
    coverImageAlt: 'Kedarkantha',
    categoryIds: [],
    isFeatured: true,
    isPublished: true,
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
  },
];

const SAMPLE_BATCHES: AdminBatch[] = [
  {
    id: 'batch-1',
    tripId: 'trip-1',
    batchCode: 'KK-DEC',
    startDate: '2026-12-20',
    endDate: '2026-12-25',
    priceInr: 5000,
    originalPriceInr: null,
    totalSeats: 20,
    bookedSeats: 4,
    reservedSeats: 0,
    seatsLeft: 16,
    status: 'OPEN',
    isPublished: true,
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
  },
];

describe('AdminBookingsSection offline booking, check-in, WhatsApp templates & exports', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('creates an offline booking, toggles check-in, builds token-gated WhatsApp link, and exports xlsx/pdf', async () => {
    let bookingsState: AdminBookingSummary[] = [];
    const onBookingsChange = vi.fn((next: AdminBookingSummary[]) => {
      bookingsState = next;
    });
    const downloadSpy = vi.spyOn(downloadUtils, 'saveBlob').mockImplementation(() => {});

    const createdBooking: AdminBookingSummary = {
      id: 'bk-off-1',
      publicReference: 'RE-OFF900',
      batchId: 'batch-1',
      status: 'CONFIRMED',
      seatCount: 2,
      totalAmountInr: 10000,
      amountPaidInr: 4000,
      balanceDueInr: 6000,
      bookingSource: 'WHATSAPP',
      passAccessToken: 'tok-secret-900',
      checkedInAt: null,
      leadName: 'Kiran Nair',
      leadEmail: 'kiran@example.com',
      leadPhone: '+919800001234',
      pickupPoint: null,
      reservedUntil: null,
      confirmedAt: '2026-12-09T10:00:00Z',
      createdAt: '2026-12-09T10:00:00Z',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/bookings/offline') && init?.method === 'POST') {
        return new Response(JSON.stringify(createdBooking), { status: 201 });
      }
      if (url.endsWith('/api/admin/bookings/bk-off-1/check-in') && init?.method === 'PATCH') {
        return new Response(
          JSON.stringify({ ...createdBooking, checkedInAt: '2026-12-09T12:00:00Z' }),
          { status: 200 },
        );
      }
      if (url.includes('/api/admin/bookings/export.xlsx')) {
        return new Response(new Blob(['xlsx-bytes']), { status: 200 });
      }
      if (url.includes('/api/admin/bookings/export.pdf')) {
        return new Response(new Blob(['%PDF-1.4']), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    const { rerender } = render(
      <AdminBookingsSection
        bookings={bookingsState}
        batches={SAMPLE_BATCHES}
        trips={SAMPLE_TRIPS}
        whatsappTemplates={{
          bookingConfirmed: 'Confirmed {name}: {passUrl}',
          balanceReminder: 'Hi {name}, balance ₹{balance} for {trip}: {passUrl}',
          pickupDetails: 'Pickup {trip}',
          certificateReady: 'Cert {name}',
        }}
        canUpdateStatus
        canInitiateRefund
        canRecordBalance
        getToken={async () => 'admin-tok'}
        onBookingsChange={onBookingsChange}
      />,
    );

    // Open offline booking modal & submit
    fireEvent.click(screen.getByRole('button', { name: '+ Offline Booking' }));
    expect(screen.getByTestId('offline-booking-modal')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Lead Name'), { target: { value: 'Kiran Nair' } });
    fireEvent.change(screen.getByLabelText('Lead Email'), {
      target: { value: 'kiran@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Lead Phone'), { target: { value: '+919800001234' } });
    fireEvent.change(screen.getByLabelText('Amount Paid Now (₹)'), { target: { value: '4000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Offline Booking' }));

    await waitFor(() => {
      expect(onBookingsChange).toHaveBeenCalledWith([createdBooking]);
    });

    rerender(
      <AdminBookingsSection
        bookings={bookingsState}
        batches={SAMPLE_BATCHES}
        trips={SAMPLE_TRIPS}
        whatsappTemplates={{
          bookingConfirmed: 'Confirmed {name}: {passUrl}',
          balanceReminder: 'Hi {name}, balance ₹{balance} for {trip}: {passUrl}',
          pickupDetails: 'Pickup {trip}',
          certificateReady: 'Cert {name}',
        }}
        canUpdateStatus
        canInitiateRefund
        canRecordBalance
        getToken={async () => 'admin-tok'}
        onBookingsChange={onBookingsChange}
      />,
    );

    expect(screen.getByText('RE-OFF900')).toBeInTheDocument();
    expect(screen.getByText('WHATSAPP')).toBeInTheDocument();

    const waLink = screen.getByRole('link', { name: 'WhatsApp' });
    expect(waLink.getAttribute('href')).toContain('tok-secret-900');

    // Toggle check-in
    fireEvent.click(screen.getByRole('button', { name: 'Check In' }));
    await waitFor(() => {
      expect(onBookingsChange).toHaveBeenCalledTimes(2);
    });

    // Exports
    // Buttons are disabled while an export runs, so wait for each download.
    fireEvent.click(screen.getByRole('button', { name: 'Export Excel' }));
    await waitFor(() => expect(downloadSpy).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Manifest PDF' })).not.toBeDisabled(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Manifest PDF' }));
    await waitFor(() => expect(downloadSpy).toHaveBeenCalledTimes(2));
  });
});
