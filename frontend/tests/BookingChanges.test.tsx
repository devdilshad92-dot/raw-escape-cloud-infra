import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import { BookingChangesPanel } from '../src/components/admin/bookings/BookingChangesPanel';
import type { AdminBatch, AdminBookingSummary, AdminTrip } from '../src/types/admin';

const BOOKING = {
  id: 'bk-1',
  publicReference: 'RE-ABC123',
  batchId: 'batch-1',
  status: 'CONFIRMED',
  seatCount: 4,
  totalAmountInr: 8000,
  balanceDueInr: 1000,
  leadName: 'Asha Menon',
  leadPhone: '+919845012345',
  travelers: [
    { id: 'tr-1', fullName: 'Asha Menon', checkedInAt: null },
    { id: 'tr-2', fullName: 'Kiran Nair', checkedInAt: '2026-01-01T06:00:00Z' },
    { id: 'tr-3', fullName: 'Ravi Das', checkedInAt: null },
  ],
} as unknown as AdminBookingSummary;

const QUOTE = {
  seats: 1,
  remainingSeats: 3,
  wholeBooking: false,
  daysBefore: 10,
  policyName: null,
  refundPercent: null,
  needsManualCharge: true,
  originalTotalInr: 8000,
  cancelledValueInr: 2000,
  chargeInr: 0,
  newTotalInr: 6000,
  paidPaise: 700000,
  refundedPaise: 0,
  refundablePaise: 100000,
  balanceDueInr: 0,
  gearToReview: [],
  invoiceNeedsCorrection: false,
};
const CANCELLATION = {
  id: 'c-1',
  kind: 'CUSTOMER',
  reason: 'Ill',
  wholeBooking: false,
  seats: 1,
  refundPercent: null,
  cancelledValueInr: 2000,
  chargeInr: 500,
  refundablePaise: 100000,
  refundedPaise: 0,
  pendingPaise: 0,
  creditedPaise: 0,
  outstandingPaise: 100000,
  createdAt: '2026-12-19T05:00:00Z',
};
const CREDITS = { enabled: false, appliedPaise: 0, applied: [], balanceDueInr: 1000, issued: [], usable: [] };

type Call = { path: string; method: string; body: Record<string, unknown>; key: string | null };

function mockApi(routes: Record<string, (call: Call) => [number, unknown]>) {
  const calls: Call[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = String(input).replace(/^.*\/api\/admin/, '');
    const method = init?.method ?? 'GET';
    const call = {
      path,
      method,
      body: init?.body ? JSON.parse(String(init.body)) : {},
      key: new Headers(init?.headers).get('Idempotency-Key'),
    };
    calls.push(call);
    const route = routes[`${method} ${path}`];
    const [status, body] = route ? route(call) : [404, { error: { code: 'x', message: path } }];
    return new Response(JSON.stringify(body), { status });
  });
  return calls;
}

const getToken = async () => 'token';
const show = (props: Partial<Parameters<typeof BookingChangesPanel>[0]> = {}) => {
  const onChanged = vi.fn();
  render(
    <BookingChangesPanel
      booking={BOOKING}
      batches={[] as AdminBatch[]}
      trips={[] as AdminTrip[]}
      getToken={getToken}
      canChange
      canSeeMoney
      canReturnMoney
      canRecordGear={false}
      onChanged={onChanged}
      {...props}
    />,
  );
  return onChanged;
};
const READS = {
  'GET /bookings/bk-1/cancellations': () => [200, []] as [number, unknown],
  'GET /bookings/bk-1/travel-credits': () => [200, CREDITS] as [number, unknown],
};

describe('booking changes', () => {
  afterEach(() => vi.restoreAllMocks());

  it('asks for a charge when no policy applies, then confirms the figures shown', async () => {
    const calls = mockApi({
      ...READS,
      'POST /bookings/bk-1/cancellations/preview': (c) => [
        200,
        c.body.chargeInr === null ? QUOTE : { ...QUOTE, needsManualCharge: false, chargeInr: 500 },
      ],
      'POST /bookings/bk-1/cancellations': () => [200, { cancellation: CANCELLATION }],
    });
    const onChanged = show();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel seats' }));
    expect(screen.getByRole('checkbox', { name: /Kiran Nair/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /Ravi Das/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Work out the refund' }));
    expect(await screen.findByText(/Enter the charge above/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Cancel 1 seat/ })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Cancellation charge/), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Work out the refund' }));
    const confirm = await screen.findByRole('button', { name: 'Cancel 1 seat(s)' });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Customer is ill' } });
    fireEvent.click(confirm);
    expect(await screen.findByText(/1 seat\(s\) cancelled/)).toBeInTheDocument();

    const sent = calls.find((c) => c.method === 'POST' && c.path.endsWith('/cancellations'));
    expect(sent?.key).toBeTruthy();
    expect(sent?.body).toMatchObject({
      travelerIds: ['tr-3'],
      unnamedSeats: 0,
      kind: 'CUSTOMER',
      chargeInr: 500,
      reason: 'Customer is ill',
      expectedRefundablePaise: 100000,
    });
    expect(onChanged).toHaveBeenCalled();
  });

  it('gives gear back by itself when everyone cancels, and says what stays charged', async () => {
    const calls = mockApi({
      ...READS,
      'POST /bookings/bk-1/cancellations/preview': () => [
        200,
        {
          ...QUOTE,
          wholeBooking: true,
          needsManualCharge: false,
          gearValueInr: 600,
          gearChargeInr: 0,
          cancelledGear: [
            { itemId: 'g1', name: 'Poles', mode: 'RENT', quantity: 2, unitPriceInr: 300, status: null },
          ],
          gearToReview: [
            { itemId: 'g2', name: 'Jacket', mode: 'RENT', quantity: 1, unitPriceInr: 400, status: 'ISSUED' },
          ],
        },
      ],
    });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel seats' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Ravi Das/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Work out the refund' }));
    expect(await screen.findByText(/Gear given back: ₹600, refunded in full/)).toBeInTheDocument();
    expect(screen.getByText(/Poles × 2 \(handover not recorded\)/)).toBeInTheDocument();
    expect(screen.getByText('Still charged: Jacket × 1.')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Jacket/ })).not.toBeInTheDocument();
    expect(calls.find((c) => c.path.endsWith('/preview'))?.body).toMatchObject({ gear: [] });
  });

  it('works the figures out again after any change', async () => {
    mockApi({
      ...READS,
      'POST /bookings/bk-1/cancellations/preview': () => [200, { ...QUOTE, needsManualCharge: false }],
    });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel seats' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Ravi Das/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Work out the refund' }));
    await screen.findByRole('button', { name: 'Cancel 1 seat(s)' });
    fireEvent.click(screen.getByRole('checkbox', { name: /Asha Menon/ }));
    expect(screen.queryByRole('button', { name: 'Cancel 1 seat(s)' })).not.toBeInTheDocument();
  });

  it('links an offline refund to its cancellation and keeps the key on a retry', async () => {
    let tries = 0;
    const calls = mockApi({
      ...READS,
      'GET /bookings/bk-1/cancellations': () => [200, [CANCELLATION]],
      'POST /bookings/bk-1/offline-refund': () => {
        tries += 1;
        return tries === 1
          ? [502, { error: { code: 'x', message: 'Try again' } }]
          : [201, { refundedPaise: 100000, bookingStatus: 'CONFIRMED' }];
      },
    });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Return money' }));
    const form = screen.getByRole('form', { name: 'Return money' });
    expect(within(form).getByLabelText('Amount (₹)')).toHaveValue(1000);
    expect(within(form).queryByText('Give travel credit')).not.toBeInTheDocument();
    fireEvent.click(within(form).getByRole('checkbox'));
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent('Try again');
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText(/refund recorded/)).toBeInTheDocument();
    const sent = calls.filter((c) => c.method === 'POST');
    expect(sent).toHaveLength(2);
    expect(sent[0].key).toBe(sent[1].key);
    expect(sent[0].body).toMatchObject({ cancellationId: 'c-1', amountInr: '1000', method: 'UPI' });
  });

  it('shows a trek leader gear only, and no money requests', async () => {
    const calls = mockApi({
      'GET /bookings/bk-1/gear': () => [
        200,
        [{ itemId: 'g1', name: 'Poles', mode: 'RENT', quantity: 2, status: 'ISSUED' }],
      ],
      'PUT /bookings/bk-1/gear': () => [
        200,
        [{ itemId: 'g1', name: 'Poles', mode: 'RENT', quantity: 2, status: 'RETURNED' }],
      ],
    });
    show({ canChange: false, canSeeMoney: false, canReturnMoney: false, canRecordGear: true });
    const select = await screen.findByLabelText(/Poles/);
    fireEvent.change(select, { target: { value: 'RETURNED' } });
    await waitFor(() => expect(select).toHaveValue('RETURNED'));
    expect(screen.queryByRole('button', { name: 'Cancel seats' })).not.toBeInTheDocument();
    expect(calls.every((c) => c.path.endsWith('/gear'))).toBe(true);
  });
});
