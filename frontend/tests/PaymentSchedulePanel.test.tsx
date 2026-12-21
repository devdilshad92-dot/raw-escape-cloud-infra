import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { PaymentSchedulePanel } from '../src/components/admin/bookings/PaymentSchedulePanel';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const view = (over: Record<string, unknown>) => ({
  id: null,
  sequence: 1,
  label: 'Deposit',
  dueOn: '2027-01-05',
  amountInr: 198000,
  coveredInr: null,
  remainingInr: null,
  paymentStatus: null,
  isOverdue: false,
  dueToday: false,
  afterDeparture: false,
  ...over,
});

const base = {
  bookingId: 'bk-1',
  revision: 0,
  state: 'NONE',
  reviewReasons: [],
  totalInr: 660000,
  coveredInr: 198000,
  balanceDueInr: 462000,
  scheduledInr: 0,
  mismatchInr: 0,
  milestones: [],
  quotationSuggestion: [
    view({ sequence: 1, label: 'Deposit', dueOn: null, amountInr: 198000 }),
    view({ sequence: 2, label: 'Second instalment', dueOn: '2027-01-10', amountInr: 264000 }),
    view({ sequence: 3, label: 'Balance', dueOn: null, amountInr: 198000 }),
  ],
};

describe('PaymentSchedulePanel', () => {
  afterEach(() => vi.restoreAllMocks());

  it('starts from the quotation terms and saves only a complete schedule, once', async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if (init?.method === 'PUT') {
        bodies.push(JSON.parse(String(init.body)));
        return json({
          ...base,
          state: 'OK',
          revision: 1,
          scheduledInr: 660000,
          quotationSuggestion: [],
          milestones: [
            view({ id: 'm1', paymentStatus: 'PAID', coveredInr: 198000, remainingInr: 0 }),
            view({ id: 'm2', sequence: 2, label: 'Second instalment', dueOn: '2027-01-10', amountInr: 264000, paymentStatus: 'UNPAID', coveredInr: 0, remainingInr: 264000, isOverdue: true }),
            view({ id: 'm3', sequence: 3, label: 'Balance', dueOn: '2027-01-20', amountInr: 198000, paymentStatus: 'UNPAID', coveredInr: 0, remainingInr: 198000 }),
          ],
        });
      }
      return json(base);
    });
    render(<PaymentSchedulePanel bookingId="bk-1" getToken={async () => 'tok'} canEdit />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start from the quotation terms' }));

    const save = screen.getByRole('button', { name: 'Save schedule' });
    expect(screen.getByText('Give every instalment a due date.')).toBeInTheDocument();
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Instalment 1 due date'), { target: { value: '2027-01-05' } });
    fireEvent.change(screen.getByLabelText('Instalment 3 due date'), { target: { value: '2027-01-20' } });
    fireEvent.change(screen.getByLabelText('Instalment 3 amount'), { target: { value: '190000' } });
    expect(screen.getByText(/₹8,000 still to place/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Instalment 3 amount'), { target: { value: '198000' } });
    expect(save).toBeDisabled(); // no reason yet
    fireEvent.change(screen.getByLabelText('Reason for this change'), { target: { value: 'Agreed with the principal' } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    fireEvent.click(save);

    expect(await screen.findByText('Payment schedule saved.')).toBeInTheDocument();
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toEqual({
      milestones: [
        { label: 'Deposit', dueOn: '2027-01-05', amountInr: 198000 },
        { label: 'Second instalment', dueOn: '2027-01-10', amountInr: 264000 },
        { label: 'Balance', dueOn: '2027-01-20', amountInr: 198000 },
      ],
      expectedRevision: 0,
      reason: 'Agreed with the principal',
    });
    expect(screen.getByText('Paid')).toBeInTheDocument();
    expect(screen.getByText('Overdue')).toBeInTheDocument();
  });

  it('offers Reload latest when someone else changed the schedule', async () => {
    let gets = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if (init?.method === 'PUT') {
        return json(
          { error: { code: 'payment_schedule_stale', message: 'Someone else changed this payment schedule after you opened it.' } },
          409,
        );
      }
      gets += 1;
      return json(base);
    });
    render(<PaymentSchedulePanel bookingId="bk-1" getToken={async () => 'tok'} canEdit />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a payment schedule' }));
    fireEvent.change(screen.getByLabelText('Instalment 1 due date'), { target: { value: '2027-01-05' } });
    fireEvent.change(screen.getByLabelText('Instalment 1 amount'), { target: { value: '660000' } });
    fireEvent.change(screen.getByLabelText('Reason for this change'), { target: { value: 'Pay in one go' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save schedule' }));
    expect(await screen.findByText(/Someone else changed this payment schedule/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reload latest' }));
    await waitFor(() => expect(gets).toBe(2));
  });

  it('shows review reasons and no payment status while the schedule needs a review', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      json({
        ...base,
        state: 'NEEDS_REVIEW',
        reviewReasons: ['The booking moved to another departure; check the due dates.'],
        quotationSuggestion: [],
        milestones: [view({ id: 'm1', amountInr: 660000 })],
      }),
    );
    render(<PaymentSchedulePanel bookingId="bk-1" getToken={async () => 'tok'} canEdit={false} />);
    expect(await screen.findByText('This schedule needs a review.')).toBeInTheDocument();
    expect(screen.getByText(/moved to another departure/)).toBeInTheDocument();
    expect(screen.queryByText('Unpaid')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change schedule' })).toBeNull();
  });
});
