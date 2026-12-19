import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { AdminBatchLedgerDrawer } from '../src/components/admin/AdminFinancePnlPanel';
import { ExpenseApprovalsPanel } from '../src/components/admin/finance/ExpenseApprovalsPanel';
import type { AdminBatchFinanceResponse, AdminFinanceEntry } from '../src/types/admin';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

const PENDING_ENTRY: AdminFinanceEntry = {
  id: 'fe-1',
  kind: 'EXPENSE',
  category: 'TAXI_JEEP',
  batchId: 'b-1',
  batchCode: 'NET-DEC',
  tripTitle: 'Netravathi Peak',
  createdByName: 'Ops Arun',
  amountPaise: 350000,
  entryDate: '2026-12-18',
  note: 'Jeep advance',
  hasReceipt: true,
  approvalStatus: 'PENDING',
  createdByAdminId: 'ops-1',
  updatedByAdminId: 'ops-1',
  createdAt: '2026-12-18T00:00:00Z',
  updatedAt: '2026-12-18T00:00:00Z',
};

describe('ExpenseApprovalsPanel', () => {
  afterEach(() => vi.restoreAllMocks());

  it('approves a pending expense and requires a note when rejecting', async () => {
    const decisions: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/admin/finance/entries/fe-1/decision') && init?.method === 'POST') {
        decisions.push(JSON.parse(String(init.body)));
        return json({ ...PENDING_ENTRY, approvalStatus: 'REJECTED' });
      }
      if (url.includes('/api/admin/finance/approvals')) return json([PENDING_ENTRY]);
      return json([]);
    });

    render(
      <ExpenseApprovalsPanel
        getToken={async () => 'tok'}
        currentAdminId="fin-1"
        isSuperAdmin={false}
      />,
    );

    expect(await screen.findByText('Ops Arun')).toBeInTheDocument();
    expect(screen.getByText(/Netravathi Peak · NET-DEC/)).toBeInTheDocument();

    // Open reject dialog and confirm note is required.
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const noteInput = await screen.findByLabelText(/Rejection note/i);
    fireEvent.change(noteInput, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm rejection' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/note is required/i);

    fireEvent.change(noteInput, { target: { value: 'Receipt is blurry' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm rejection' }));

    await waitFor(() => expect(decisions.length).toBe(1));
    expect(decisions[0]).toEqual({ decision: 'REJECTED', note: 'Receipt is blurry' });
  });

  it('hides Approve for own submission when not super admin', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).includes('/api/admin/finance/approvals')) return json([PENDING_ENTRY]);
      return json([]);
    });

    render(
      <ExpenseApprovalsPanel
        getToken={async () => 'tok'}
        currentAdminId="ops-1"
        isSuperAdmin={false}
      />,
    );

    expect(await screen.findByText(/Another finance manager or super admin/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });

  it('shows Pending/Rejected badges and Pending, not counted line in batch ledger', async () => {
    const ledgerData: AdminBatchFinanceResponse = {
      pnl: {
        batchId: 'b-1',
        tripId: 't-1',
        tripTitle: 'Netravathi Peak',
        batchCode: 'NET-DEC',
        startDate: '2026-12-20',
        endDate: '2026-12-22',
        status: 'OPEN',
        bookedSeats: 10,
        totalSeats: 20,
        collectedPaise: 2500000,
        refundedPaise: 0,
        marginPaise: 0,
        expensePaise: 500000,
        pendingExpensesPaise: 350000,
        expenseByCategoryPaise: {},
        netProfitPaise: 2000000,
      },
      entries: [
        PENDING_ENTRY,
        {
          ...PENDING_ENTRY,
          id: 'fe-2',
          approvalStatus: 'REJECTED',
          decisionNote: 'Duplicate bill',
        },
      ],
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json(ledgerData));

    render(
      <AdminBatchLedgerDrawer
        getToken={async () => 'tok'}
        batchId="b-1"
        title="Netravathi · NET-DEC"
        onClose={() => {}}
      />,
    );

    expect(await screen.findByText(/Pending, not counted: ₹3,500/)).toBeInTheDocument();
    expect(screen.getByText('Pending')).toBeInTheDocument();
    expect(screen.getByText('Rejected')).toBeInTheDocument();
    expect(screen.getByText(/Duplicate bill/)).toBeInTheDocument();
  });
});
