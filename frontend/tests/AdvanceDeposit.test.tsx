import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminBatchesSection } from '../src/components/admin/AdminBatchesSection';
import { AdminBookingsSection } from '../src/components/admin/AdminBookingsSection';
import type { AdminBatch, AdminBookingSummary, AdminTrip } from '../src/types/admin';
import { getRoleCapabilities } from '../src/utils/adminRoles';
import { parseAdvanceDeposit } from '../src/utils/referencePrice';

const getToken = vi.fn(async () => 'token');

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const ADVANCE_BOOKING: AdminBookingSummary = {
  id: 'bk-1',
  publicReference: 'RE-DEPOSIT01',
  batchId: 'batch-1',
  status: 'CONFIRMED',
  seatCount: 2,
  subtotalInr: 12000,
  totalAmountInr: 12000,
  paymentOption: 'ADVANCE',
  upfrontAmountInr: 3000,
  balanceDueInr: 9000,
  balancePaidAt: null,
  leadName: 'Asha Menon',
  leadEmail: 'asha@example.com',
  leadPhone: '+919800000000',
  pickupPoint: null,
  reservedUntil: null,
  confirmedAt: '2026-12-01T10:00:00Z',
  createdAt: '2026-12-01T09:50:00Z',
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('parseAdvanceDeposit', () => {
  it('accepts blank or a whole amount below the price', () => {
    expect(parseAdvanceDeposit(' ', 2599)).toEqual({ ok: true, value: null });
    expect(parseAdvanceDeposit('1000', 2599)).toEqual({ ok: true, value: 1000 });
  });

  it.each([
    ['0', /above zero/],
    ['99.5', /above zero/],
    ['2599', /lower than the selling price/],
  ])('rejects %s', (raw, message) => {
    const result = parseAdvanceDeposit(raw, 2599);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(message);
  });
});

describe('balance recording access', () => {
  it('is available to operations, finance, and super admins only', () => {
    expect(getRoleCapabilities('operations_manager').canRecordBalancePayments).toBe(true);
    expect(getRoleCapabilities('finance_manager').canRecordBalancePayments).toBe(true);
    expect(getRoleCapabilities('super_admin').canRecordBalancePayments).toBe(true);
    expect(getRoleCapabilities('content_manager').canRecordBalancePayments).toBe(false);
  });
});

describe('<AdminBookingsSection> balances', () => {
  it('shows the balance and records an offline collection', async () => {
    const onBookingsChange = vi.fn();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ ...ADVANCE_BOOKING, balanceDueInr: 0, balancePaidAt: '2026-12-09T10:00:00Z' }),
    );

    render(
      <AdminBookingsSection
        bookings={[ADVANCE_BOOKING]}
        canUpdateStatus={false}
        canInitiateRefund={false}
        canRecordBalance
        getToken={getToken}
        onBookingsChange={onBookingsChange}
      />,
    );

    expect(screen.getByTestId('booking-balance-RE-DEPOSIT01')).toHaveTextContent(
      'Balance due ₹9,000',
    );
    fireEvent.click(screen.getByRole('button', { name: 'More actions for RE-DEPOSIT01' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Record Balance' }));
    fireEvent.change(screen.getByLabelText('Method'), { target: { value: 'CASH' } });
    fireEvent.change(screen.getByLabelText(/Transaction reference/), {
      target: { value: ' RCPT-7 ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Record Payment' }));

    expect(await screen.findByText('Recorded ₹9,000 payment for RE-DEPOSIT01.')).toBeInTheDocument();
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toContain('/api/admin/bookings/bk-1/record-payment');
    expect(JSON.parse(String(init?.body))).toEqual({
      method: 'CASH',
      amountInr: 9000,
      reference: 'RCPT-7',
    });
    expect(onBookingsChange).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'bk-1', balanceDueInr: 0 }),
    ]);
  });

  it('hides the action without permission or once the balance is paid', () => {
    const { rerender } = render(
      <AdminBookingsSection
        bookings={[ADVANCE_BOOKING]}
        canUpdateStatus={false}
        canInitiateRefund
        getToken={getToken}
        onBookingsChange={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Record Balance' })).not.toBeInTheDocument();

    rerender(
      <AdminBookingsSection
        bookings={[{ ...ADVANCE_BOOKING, balanceDueInr: 0 }]}
        canUpdateStatus={false}
        canInitiateRefund
        canRecordBalance
        getToken={getToken}
        onBookingsChange={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Record Balance' })).not.toBeInTheDocument();
    expect(screen.getByTestId('booking-balance-RE-DEPOSIT01')).toHaveTextContent('Balance paid');
  });
});

describe('<AdminBatchesSection> deposits', () => {
  const trips = [{ id: 'trip-1', title: 'Netravathi Peak Trek' }] as AdminTrip[];

  it('rejects a deposit that is not below the price and sends a valid one', async () => {
    const created: AdminBatch = {
      id: 'b-new',
      tripId: 'trip-1',
      batchCode: 'NP-99',
      startDate: '2099-01-10',
      endDate: '2099-01-11',
      priceInr: 2599,
      originalPriceInr: null,
      advanceAmountInr: 1000,
      totalSeats: 20,
      bookedSeats: 0,
      reservedSeats: 0,
      seatsLeft: 20,
      status: 'OPEN',
      isPublished: true,
      createdAt: '2026-12-09T00:00:00Z',
      updatedAt: '2026-12-09T00:00:00Z',
    };
    // Fresh Response per call: the embedded P&L panel also fetches on mount.
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => jsonResponse(created, 201));
    const onBatchesChange = vi.fn();
    render(
      <AdminBatchesSection
        batches={[]}
        trips={trips}
        canManageBatches
        getToken={getToken}
        onBatchesChange={onBatchesChange}
      />,
    );
    fireEvent.change(screen.getByLabelText('Batch Code'), { target: { value: 'NP-99' } });
    fireEvent.change(screen.getByLabelText('Start Date'), { target: { value: '2099-01-10' } });
    fireEvent.change(screen.getByLabelText('End Date'), { target: { value: '2099-01-11' } });

    const deposit = screen.getByLabelText(/Advance deposit per seat/);
    fireEvent.change(deposit, { target: { value: '2599' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Batch' }));
    expect(await screen.findByText(/lower than the selling price/)).toBeInTheDocument();
    // The embedded P&L panel may GET /finance/pnl; no batch write may be sent.
    expect(fetchSpy.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);

    fireEvent.change(deposit, { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Batch' }));
    expect(await screen.findByText('Created NP-99.')).toBeInTheDocument();
    const batchPost = fetchSpy.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(String(batchPost?.[1]?.body))).toMatchObject({
      advanceAmountInr: 1000,
      priceInr: 2599,
    });
  });
});
