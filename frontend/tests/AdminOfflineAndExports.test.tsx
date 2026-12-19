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

  it('links to the offline desk, toggles check-in, builds token-gated WhatsApp link, and exports xlsx/pdf', async () => {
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

    bookingsState = [createdBooking];
    const onOpenOfflineDesk = vi.fn();
    render(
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
        onOpenOfflineDesk={onOpenOfflineDesk}
      />,
    );

    // The shortcut jumps to the dedicated Offline Booking desk instead of a modal.
    expect(screen.getByRole('button', { name: '+ New Offline Booking' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '+ New Offline Booking' }));
    expect(onOpenOfflineDesk).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('offline-booking-modal')).not.toBeInTheDocument();

    expect(screen.getByText('RE-OFF900')).toBeInTheDocument();
    expect(screen.getByText('WHATSAPP')).toBeInTheDocument();

    const waLink = screen.getByRole('link', { name: 'WhatsApp' });
    expect(waLink.getAttribute('href')).toContain('tok-secret-900');

    // Toggle check-in
    fireEvent.click(screen.getByRole('button', { name: 'Check In' }));
    await waitFor(() => {
      expect(onBookingsChange).toHaveBeenCalledTimes(1);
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

  it('filters by active trip and batch, shows row pills, KPI strip, Checked In ✓, and passes filters to exports', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/admin/bookings/export.')) {
        return new Response(new Blob(['bytes']), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    vi.spyOn(downloadUtils, 'saveBlob').mockImplementation(() => {});

    const trips: AdminTrip[] = [
      ...SAMPLE_TRIPS,
      {
        ...SAMPLE_TRIPS[0],
        id: 'trip-2',
        slug: 'netravathi',
        title: 'Netravathi Peak Trek',
        isPublished: true,
      },
      {
        ...SAMPLE_TRIPS[0],
        id: 'trip-3',
        slug: 'archived-trek',
        title: 'Archived Trek',
        isPublished: false,
      },
    ];

    const batches: AdminBatch[] = [
      ...SAMPLE_BATCHES,
      {
        ...SAMPLE_BATCHES[0],
        id: 'batch-2',
        tripId: 'trip-2',
        batchCode: 'NV-DEC',
        startDate: '2026-12-13',
        endDate: '2026-12-14',
      },
    ];

    const bookings: AdminBookingSummary[] = [
      {
        id: 'bk-1',
        publicReference: 'RE-KK100',
        batchId: 'batch-1',
        status: 'CONFIRMED',
        seatCount: 2,
        totalAmountInr: 10000,
        balanceDueInr: 2000,
        leadName: 'Asha Menon',
        leadEmail: 'asha@example.com',
        leadPhone: '+919900001111',
        pickupPoint: null,
        checkedInAt: '2026-12-10T08:00:00Z',
        reservedUntil: null,
        confirmedAt: '2026-12-01T10:00:00Z',
        createdAt: '2026-12-01T10:00:00Z',
      },
      {
        id: 'bk-2',
        publicReference: 'RE-NV200',
        batchId: 'batch-2',
        status: 'CONFIRMED',
        seatCount: 3,
        totalAmountInr: 9000,
        balanceDueInr: 0,
        leadName: 'Rahul Dev',
        leadEmail: 'rahul@example.com',
        leadPhone: '+919900002222',
        pickupPoint: null,
        checkedInAt: null,
        reservedUntil: null,
        confirmedAt: '2026-12-02T10:00:00Z',
        createdAt: '2026-12-02T10:00:00Z',
      },
    ];

    render(
      <AdminBookingsSection
        bookings={bookings}
        batches={batches}
        trips={trips}
        canUpdateStatus
        canInitiateRefund={false}
        getToken={async () => 'admin-tok'}
        onBookingsChange={vi.fn()}
      />,
    );

    // Only active (published) trips appear in All Trips dropdown
    const tripSelect = screen.getByLabelText('Filter bookings by trip') as HTMLSelectElement;
    expect(Array.from(tripSelect.options).map((o) => o.text)).toEqual([
      'All Trips',
      'Kedarkantha Winter Trek',
      'Netravathi Peak Trek',
    ]);

    // Row pills show Trip Title • Batch Date
    expect(screen.getByTestId('admin-booking-trip-batch-RE-KK100')).toHaveTextContent(
      'Kedarkantha Winter Trek • 20 Dec',
    );
    expect(screen.getByTestId('admin-booking-trip-batch-RE-NV200')).toHaveTextContent(
      'Netravathi Peak Trek • 13 Dec',
    );

    // Checked In ✓ state feedback
    expect(screen.getByRole('button', { name: 'Checked In ✓' })).toBeInTheDocument();

    // KPI strip reflects all matching rows initially
    const kpiStrip = screen.getByTestId('bookings-kpi-strip');
    expect(kpiStrip).toHaveTextContent('5');
    expect(kpiStrip).toHaveTextContent('₹17,000');
    expect(kpiStrip).toHaveTextContent('₹2,000');
    expect(kpiStrip).toHaveTextContent('1 / 2');

    // Filter by Netravathi Peak Trek -> dynamically narrows All Batches and updates KPIs
    fireEvent.change(tripSelect, { target: { value: 'trip-2' } });
    expect(screen.queryByText('RE-KK100')).not.toBeInTheDocument();
    expect(screen.getByText('RE-NV200')).toBeInTheDocument();
    expect(kpiStrip).toHaveTextContent('3');
    expect(kpiStrip).toHaveTextContent('₹9,000');
    expect(kpiStrip).toHaveTextContent('0 / 1');

    const batchSelect = screen.getByLabelText('Filter bookings by batch') as HTMLSelectElement;
    expect(Array.from(batchSelect.options).map((o) => o.value)).toEqual(['ALL', 'batch-2']);

    // Select batch-2 and export Manifest PDF -> passes tripId & batchId
    fireEvent.change(batchSelect, { target: { value: 'batch-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Manifest PDF' }));
    await waitFor(() => {
      const exportCalls = fetchSpy.mock.calls.filter(([u]) =>
        String(u).includes('/api/admin/bookings/export.pdf'),
      );
      expect(exportCalls).toHaveLength(1);
      expect(JSON.parse(String(exportCalls[0][1]?.body))).toMatchObject({
        tripId: 'trip-2',
        batchId: 'batch-2',
      });
    });

    // Status filter pills + More Actions menu
    fireEvent.click(screen.getByRole('button', { name: 'Reserved' }));
    expect(screen.getByText('No matching bookings found.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmed' }));
    expect(screen.getByText('RE-NV200')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'More actions for RE-NV200' }));
    expect(screen.getByRole('menuitem', { name: 'Mark Completed' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Cancel' })).toBeInTheDocument();
  });
});

describe('AdminBookingsSection gear payment refunds', () => {
  afterEach(() => vi.restoreAllMocks());

  it('refunds a stray gear payment on a cancelled booking with its payment id', async () => {
    const cancelled = {
      id: 'bk-gear-1',
      publicReference: 'RE-GEAR1',
      batchId: 'batch-1',
      status: 'CANCELLED',
      seatCount: 1,
      totalAmountInr: 5000,
      amountPaidInr: 0,
      balanceDueInr: 0,
      bookingSource: 'WEBSITE',
      leadName: 'Gear Buyer',
      leadEmail: 'gear@example.com',
      leadPhone: '+919800009999',
      createdAt: '2026-12-09T10:00:00Z',
      gearPayments: [
        { id: 'pay-gear-1', amountPaise: 60000, status: 'CAPTURED', refundedPaise: 0, createdAt: '2026-12-09T11:00:00Z' },
        { id: 'pay-gear-2', amountPaise: 20000, status: 'CAPTURED', refundedPaise: 20000, createdAt: '2026-12-09T12:00:00Z' },
      ],
    } as unknown as AdminBookingSummary;
    const refundBodies: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/bookings/bk-gear-1/refund') && init?.method === 'POST') {
        refundBodies.push(JSON.parse(String(init.body)));
        return new Response(
          JSON.stringify({ id: 'rf-1', bookingId: 'bk-gear-1', paymentId: 'pay-gear-1', amountPaise: 60000, status: 'PENDING' }),
          { status: 202 },
        );
      }
      return new Response(JSON.stringify([cancelled]), { status: 200 });
    });

    render(
      <AdminBookingsSection
        bookings={[cancelled]}
        batches={SAMPLE_BATCHES}
        trips={SAMPLE_TRIPS}
        canUpdateStatus={false}
        canInitiateRefund
        canRecordBalance={false}
        getToken={async () => 'admin-tok'}
        onBookingsChange={() => {}}
      />,
    );

    fireEvent.click(screen.getAllByRole('button', { name: 'More actions for RE-GEAR1' })[0]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Refund' }));
    const picker = screen.getByLabelText('Payment to refund');
    // Cancelled: no booking-payment option, and fully refunded gear payments are hidden.
    expect(Array.from((picker as HTMLSelectElement).options).map((o) => o.value)).toEqual(['pay-gear-1']);
    fireEvent.change(screen.getByPlaceholderText('Reason for refund'), { target: { value: 'Trip cancelled' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit Refund' }));
    await waitFor(() => expect(refundBodies).toHaveLength(1));
    expect(refundBodies[0]).toMatchObject({ paymentId: 'pay-gear-1', reason: 'Trip cancelled', amountPaise: null });
  });

  it('reuses the same refund key while the outcome is unknown and a new one after a refusal', async () => {
    const booking = {
      id: 'bk-key-1',
      publicReference: 'RE-KEY1',
      batchId: 'batch-1',
      status: 'CANCELLED',
      seatCount: 1,
      totalAmountInr: 5000,
      amountPaidInr: 0,
      balanceDueInr: 0,
      bookingSource: 'WEBSITE',
      leadName: 'Gear Buyer',
      leadEmail: 'gear@example.com',
      leadPhone: '+919800009999',
      createdAt: '2026-12-09T10:00:00Z',
      gearPayments: [
        { id: 'pay-key-1', amountPaise: 60000, status: 'CAPTURED', refundedPaise: 0, createdAt: '2026-12-09T12:00:00Z' },
      ],
    } as unknown as AdminBookingSummary;
    const keys: (string | null)[] = [];
    const replies = [
      new Response(JSON.stringify({ error: { code: 'refund_unconfirmed', message: 'Not confirmed yet' } }), { status: 502 }),
      new Response(JSON.stringify({ error: { code: 'refund_rejected', message: 'Refused by provider' } }), { status: 502 }),
      new Response(
        JSON.stringify({ id: 'rf-2', bookingId: 'bk-key-1', paymentId: 'pay-key-1', amountPaise: 60000, status: 'PENDING' }),
        { status: 202 },
      ),
    ];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).endsWith('/refund') && init?.method === 'POST') {
        keys.push(new Headers(init.headers).get('Idempotency-Key'));
        return replies[keys.length - 1];
      }
      return new Response(JSON.stringify([booking]), { status: 200 });
    });

    render(
      <AdminBookingsSection
        bookings={[booking]}
        batches={SAMPLE_BATCHES}
        trips={SAMPLE_TRIPS}
        canUpdateStatus={false}
        canInitiateRefund
        canRecordBalance={false}
        getToken={async () => 'admin-tok'}
        onBookingsChange={() => {}}
      />,
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'More actions for RE-KEY1' })[0]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Refund' }));
    fireEvent.change(screen.getByPlaceholderText('Reason for refund'), { target: { value: 'Trip cancelled' } });

    fireEvent.click(screen.getByRole('button', { name: 'Submit Refund' }));
    await screen.findByText('Not confirmed yet');
    fireEvent.click(screen.getByRole('button', { name: 'Submit Refund' }));
    await screen.findByText('Refused by provider');
    fireEvent.click(screen.getByRole('button', { name: 'Submit Refund' }));
    await screen.findByText(/Refund PENDING initiated/);

    expect(keys[0]).toMatch(/^[\w-]{8,64}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });
});
