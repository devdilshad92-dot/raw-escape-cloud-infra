import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import { AdminFinancePnlPanel } from '../src/components/admin/AdminFinancePnlPanel';
import { AdminOfflineBookingDesk } from '../src/components/admin/AdminOfflineBookingDesk';
import { CustomerRosterCard } from '../src/components/booking/CustomerRosterCard';
import type { AdminBatch, AdminBookingSummary, AdminTrip } from '../src/types/admin';
import type { BookingReservation } from '../src/types/booking';

const TRIPS = [
  { id: 'trip-1', title: 'Netravathi Peak', packages: [], gearItems: [] },
] as unknown as AdminTrip[];

const BATCHES = [
  {
    id: 'batch-1',
    tripId: 'trip-1',
    batchCode: 'NV-JAN',
    startDate: '2027-01-10',
    endDate: '2027-01-11',
    priceInr: 3000,
    totalSeats: 20,
    bookedSeats: 4,
    reservedSeats: 0,
    status: 'OPEN',
  },
] as unknown as AdminBatch[];

const CREATED: AdminBookingSummary = {
  id: 'bk-1',
  publicReference: 'RE-QUICK1',
  batchId: 'batch-1',
  status: 'CONFIRMED',
  seatCount: 3,
  totalAmountInr: 9000,
  amountPaidInr: 2000,
  balanceDueInr: 7000,
  bookingSource: 'WHATSAPP',
  leadReferralSource: 'Shibil',
  forestPermitTaken: false,
  passAccessToken: 'pass-tok-1',
  leadName: 'Ameen',
  leadEmail: '',
  leadPhone: '+919800001111',
  travelers: [],
  createdAt: new Date().toISOString(),
} as unknown as AdminBookingSummary;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

describe('Offline Booking desk', () => {
  afterEach(() => vi.restoreAllMocks());

  it('counts held and blocked seats before enabling a group booking', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json([]));
    render(
      <AdminOfflineBookingDesk
        canRecordBalance={false}
        batches={[{ ...BATCHES[0], totalSeats: 8, reservedSeats: 2, blockedSeats: 1 }]}
        trips={TRIPS}
        bookings={[]}
        getToken={async () => 'tok'}
        onBookingsChange={vi.fn()}
      />,
    );
    const submit = await screen.findByRole('button', { name: 'Create Offline Booking' });
    expect(submit).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Add seat' }));
    expect(screen.getByText(/Only 1 seat left/)).toBeInTheDocument();
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove seat' }));
    expect(submit).toBeEnabled();
  });

  it('creates a booking from 4 quick inputs, then offers a token roster link and 1-tap actions', async () => {
    const posted: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/bookings/referral-sources')) return json(['Shibil', 'Thasni']);
      if (url.endsWith('/api/admin/bookings/offline') && init?.method === 'POST') {
        posted.push(JSON.parse(String(init.body)));
        return json(CREATED, 201);
      }
      if (url.endsWith('/api/admin/bookings/bk-1/forest-permit')) {
        return json({ ...CREATED, forestPermitTaken: true });
      }
      if (url.endsWith('/api/admin/bookings/bk-1/balance-payment')) {
        return json({ ...CREATED, balanceDueInr: 0 });
      }
      return json([]);
    });

    let bookings: AdminBookingSummary[] = [];
    const onBookingsChange = vi.fn((next: AdminBookingSummary[]) => {
      bookings = next;
    });
    const { rerender } = render(
      <AdminOfflineBookingDesk
        batches={BATCHES}
        trips={TRIPS}
        bookings={bookings}
        getToken={async () => 'tok'}
        onBookingsChange={onBookingsChange}
        canRecordBalance
      />,
    );

    expect(await screen.findByRole('button', { name: 'Thasni' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Instagram' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Direct' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Lead Name'), { target: { value: 'Ameen' } });
    fireEvent.change(screen.getByLabelText('Lead Phone'), { target: { value: '+919800001111' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add seat' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add seat' }));
    fireEvent.change(screen.getByLabelText('Advance Paid (₹)'), { target: { value: '2000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Shibil' }));
    expect(screen.getByTestId('offline-booking-estimate')).toHaveTextContent('Balance');
    fireEvent.click(screen.getByRole('button', { name: 'Create Offline Booking' }));

    await waitFor(() => expect(onBookingsChange).toHaveBeenCalledWith([CREATED]));
    expect(posted[0]).toMatchObject({
      batchId: 'batch-1',
      leadName: 'Ameen',
      leadPhone: '+919800001111',
      leadEmail: '',
      seatCount: 3,
      amountPaidInr: 2000,
      leadReferralSource: 'Shibil',
      travelers: [],
    });

    const success = screen.getByTestId('offline-booking-success');
    const sendLink = within(success).getByRole('link', { name: 'Send Roster Link on WhatsApp' });
    expect(sendLink.getAttribute('href')).toContain('wa.me/919800001111');
    expect(decodeURIComponent(sendLink.getAttribute('href') ?? '')).toContain(
      '/booking/RE-QUICK1?token=pass-tok-1',
    );
    // Form resets for the next chat.
    expect((screen.getByLabelText('Lead Name') as HTMLInputElement).value).toBe('');

    rerender(
      <AdminOfflineBookingDesk
        batches={BATCHES}
        trips={TRIPS}
        bookings={bookings}
        getToken={async () => 'tok'}
        onBookingsChange={onBookingsChange}
        canRecordBalance
      />,
    );
    const card = screen.getByTestId('roster-card-RE-QUICK1');
    fireEvent.click(within(card).getByRole('button', { name: 'Permit: Pending' }));
    await waitFor(() =>
      expect(onBookingsChange).toHaveBeenLastCalledWith([{ ...CREATED, forestPermitTaken: true }]),
    );

    fireEvent.click(within(card).getByRole('button', { name: /Mark Paid/ }));
    fireEvent.click(within(card).getByRole('button', { name: 'Cash ✓' }));
    await waitFor(() =>
      expect(onBookingsChange).toHaveBeenLastCalledWith([{ ...CREATED, balanceDueInr: 0 }]),
    );
  });

  it('combines the country code into E.164 and saves Traveller 1 DOB + ID with co-traveller rows per seat', async () => {
    const posted: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/bookings/offline') && init?.method === 'POST') {
        posted.push(JSON.parse(String(init.body)));
        return json({ ...CREATED, leadPhone: '+971501234567' }, 201);
      }
      return json([]);
    });
    render(
      <AdminOfflineBookingDesk
        batches={BATCHES}
        trips={TRIPS}
        bookings={[]}
        getToken={async () => 'tok'}
        onBookingsChange={vi.fn()}
        canRecordBalance
      />,
    );

    fireEvent.change(screen.getByLabelText('Lead Name'), { target: { value: 'Ameen' } });
    expect(screen.getByLabelText('Lead phone country code')).toHaveValue('+91');
    fireEvent.change(screen.getByLabelText('Lead phone country code'), { target: { value: '+971' } });
    fireEvent.change(screen.getByLabelText('Lead Phone'), { target: { value: '50-123 4567' } });
    expect(screen.getByLabelText('Lead Phone')).toHaveValue('501234567');
    fireEvent.click(screen.getByRole('button', { name: 'Add seat' }));

    expect(screen.getByLabelText('Traveller 1 full name')).toHaveValue('Ameen');
    expect(screen.getByLabelText('Traveller 2 full name')).toBeInTheDocument();
    expect(screen.queryByLabelText('Traveller 3 full name')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Traveller 1 date of birth'), { target: { value: '1995-04-12' } });
    fireEvent.change(screen.getByLabelText('Traveller 1 ID type'), { target: { value: 'Aadhaar' } });
    fireEvent.change(screen.getByLabelText('Traveller 1 ID number'), { target: { value: '1234 5678 9012' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Offline Booking' }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({
      leadPhone: '+971501234567',
      seatCount: 2,
      travelers: [
        {
          fullName: 'Ameen',
          phone: '+971501234567',
          dob: '1995-04-12',
          idProofType: 'Aadhaar',
          idProofNumber: '1234 5678 9012',
        },
      ],
    });
    const sendLink = within(screen.getByTestId('offline-booking-success')).getByRole('link', {
      name: 'Send Roster Link on WhatsApp',
    });
    expect(sendLink.getAttribute('href')).toContain('wa.me/971501234567');
  });

  it('requires a 10-digit number for +91', () => {
    render(
      <AdminOfflineBookingDesk
        batches={BATCHES}
        trips={TRIPS}
        bookings={[]}
        getToken={async () => 'tok'}
        onBookingsChange={vi.fn()}
        canRecordBalance
      />,
    );
    fireEvent.change(screen.getByLabelText('Lead Name'), { target: { value: 'Ameen' } });
    fireEvent.change(screen.getByLabelText('Lead Phone'), { target: { value: '98000' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Quick offline booking' }));
    expect(screen.getByText('Enter a 10-digit mobile number.')).toBeInTheDocument();
  });
});

describe('Finance P&L panel', () => {
  afterEach(() => vi.restoreAllMocks());

  const summary = (month: string, net: number) => ({
    month,
    collectedPaise: 800000,
    refundedPaise: 50000,
    marginPaise: 40000,
    expensePaise: 150000,
    overheadPaise: 100000,
    overheadByCategoryPaise: { MARKETING: 100000 },
    netProfitPaise: net,
    hasActivity: true,
  });

  it('shows server totals, month-over-month change, and logs an overhead with a chip', async () => {
    const posts: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/admin/finance/entries') && init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return json({}, 201);
      }
      if (url.includes('/api/admin/finance/pnl')) {
        return json({
          month: '2026-12',
          summary: summary('2026-12', 540000),
          previous: summary('2026-11', 500000),
          batches: [],
          overheads: [],
        });
      }
      return json([]);
    });

    render(<AdminFinancePnlPanel getToken={async () => 'tok'} mode="full" />);
    const cards = await screen.findByTestId('pnl-summary-cards');
    expect(cards).toHaveTextContent('₹7,500'); // collected − refunds
    expect(cards).toHaveTextContent('₹5,400');
    expect(cards).toHaveTextContent('+₹400 vs');

    fireEvent.click(screen.getByRole('radio', { name: 'Salary' }));
    fireEvent.change(screen.getByLabelText('Amount (₹)'), { target: { value: '12000.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Overhead' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({
      kind: 'OVERHEAD',
      category: 'SALARY',
      amountInr: '12000.5',
      batchId: null,
    });
  });
});

describe('Quick tap-chip expense logger', () => {
  afterEach(() => vi.restoreAllMocks());

  const money = (month: string, over: Record<string, unknown> = {}) => ({
    month,
    collectedPaise: 1000000,
    refundedPaise: 0,
    marginPaise: 0,
    expensePaise: 200000,
    overheadPaise: 100000,
    overheadByCategoryPaise: {},
    netProfitPaise: 700000,
    hasActivity: true,
    ...over,
  });
  const batchRow = {
    batchId: 'b-38',
    tripTitle: 'Netravathi Peak Trek',
    batchCode: 'Batch #38',
    bookedSeats: 16,
    totalSeats: 20,
    collectedPaise: 1000000,
    refundedPaise: 0,
    marginPaise: 0,
    expensePaise: 0,
    netProfitPaise: 1000000,
  };
  const pnlResponse = {
    month: '2026-12',
    summary: money('2026-12'),
    previous: money('2026-11', { hasActivity: false }),
    batches: [batchRow],
    overheads: [],
  };

  it('logs a chip expense to the chosen departing batch and shows the margin', async () => {
    const posts: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/admin/finance/entries') && init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return json({}, 201);
      }
      if (url.includes('/api/admin/finance/pnl')) return json(pnlResponse);
      return json([]);
    });

    render(<AdminFinancePnlPanel getToken={async () => 'tok'} mode="full" />);
    expect(await screen.findByTestId('pnl-summary-cards')).toHaveTextContent('70% margin');

    const logger = screen.getByRole('region', { name: 'Quick Tap-Chip Expense Logger' });
    fireEvent.click(within(logger).getByRole('radio', { name: 'Local Guide' }));
    fireEvent.change(within(logger).getByLabelText('Amount (₹)'), { target: { value: '1,200' } });
    fireEvent.click(within(logger).getByRole('button', { name: 'Log Expense' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({
      kind: 'EXPENSE',
      category: 'LOCAL_GUIDE',
      batchId: 'b-38',
      amountInr: '1200',
    });
    expect(await within(logger).findByRole('status')).toHaveTextContent('Logged Local Guide ₹1200.');
  });

  it('rejects an invalid amount without calling the API', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => json(pnlResponse));
    render(<AdminFinancePnlPanel getToken={async () => 'tok'} mode="full" />);
    const logger = await screen.findByRole('region', { name: 'Quick Tap-Chip Expense Logger' });
    fireEvent.change(within(logger).getByLabelText('Amount (₹)'), { target: { value: '0' } });
    fireEvent.click(within(logger).getByRole('button', { name: 'Log Expense' }));
    expect(await within(logger).findByRole('alert')).toHaveTextContent('Enter an amount');
    // Only writes matter here: the page may still be loading its own figures.
    expect(fetchSpy.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
  });
});

describe('Customer roster card', () => {
  afterEach(() => vi.restoreAllMocks());

  const booking = {
    publicReference: 'RE-QUICK1',
    seatCount: 2,
    forestPermitTaken: false,
    travelers: [
      {
        id: 'tr-1',
        fullName: 'Ameen',
        dob: null,
        idProofType: 'Aadhaar',
        idProofNumber: '••••••••9012',
        forestPermitTaken: false,
      },
    ],
  } as unknown as BookingReservation;

  it('adds a co-traveller up to the seat count and keeps masked IDs untouched', async () => {
    let sent: { travelers: Record<string, unknown>[] } | null = null;
    let sentUrl = '';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      sentUrl = String(input);
      sent = JSON.parse(String(init?.body));
      return json(booking);
    });
    const onUpdated = vi.fn();
    render(<CustomerRosterCard booking={booking} shareToken="pass-tok-1" onUpdated={onUpdated} />);

    expect(screen.getByText('Forest Permit: Pending')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Add traveller/ }));
    expect(screen.queryByRole('button', { name: /Add traveller/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Traveller 2 full name'), { target: { value: 'Co One' } });
    fireEvent.change(screen.getByLabelText('Traveller 2 ID number'), {
      target: { value: 'ABCDE1234F' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save group details' }));

    await waitFor(() => expect(onUpdated).toHaveBeenCalled());
    expect(sentUrl).toMatch(/\/api\/public\/bookings\/RE-QUICK1\/roster$/);
    expect(sent!.travelers[0]).toMatchObject({ travelerId: 'tr-1', idProofNumber: booking.travelers[0].idProofNumber });
    expect(sent!.travelers[1]).toMatchObject({ travelerId: null, fullName: 'Co One', idProofNumber: 'ABCDE1234F' });
    expect(JSON.stringify(sent)).not.toContain('forestPermitTaken');
  });
});
