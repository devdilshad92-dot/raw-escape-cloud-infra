import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminAvailabilitySection } from '../src/components/admin/AdminAvailabilitySection';
import { ReimbursementsPanel } from '../src/components/admin/finance/ReimbursementsPanel';
import { AdminFinanceEntryForm } from '../src/components/admin/AdminFinanceEntryForm';
import { NotificationBell } from '../src/components/admin/NotificationBell';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('Staff availability, reimbursements and notification preferences', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('renders availability tab with own time off and manager 14-day view', async () => {
    // The 14-day view starts today, so fix today to the date the fixture was written for.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-19T06:00:00Z'));
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/admin/availability/mine')) {
        return jsonResponse([
          {
            id: 't1',
            adminUserId: 'u1',
            adminName: 'Ops User',
            startDate: '2026-12-20',
            endDate: '2026-12-21',
            note: 'Personal leave',
            createdAt: '2026-12-19T00:00:00Z',
            updatedAt: '2026-12-19T00:00:00Z',
          },
        ]);
      }
      if (url.includes('/api/admin/availability?')) {
        return jsonResponse({
          fromDate: '2026-12-19',
          toDate: '2027-01-01',
          staff: [
            {
              adminUserId: 'u1',
              fullName: 'Ops User',
              role: 'operations_manager',
              timeOff: [
                {
                  id: 't1',
                  adminUserId: 'u1',
                  adminName: 'Ops User',
                  startDate: '2026-12-20',
                  endDate: '2026-12-21',
                  note: 'Personal leave',
                  createdAt: '2026-12-19T00:00:00Z',
                  updatedAt: '2026-12-19T00:00:00Z',
                },
              ],
              departures: [],
            },
          ],
        });
      }
      return jsonResponse({});
    });

    render(
      <AdminAvailabilitySection
        getToken={async () => 'tok'}
        currentAdminId="u1"
        isSuperAdmin={false}
        canManageTeam
        showOwnReimbursements={false}
      />,
    );

    expect(await screen.findByText('My time off')).toBeInTheDocument();
    expect(await screen.findByText('Team availability (14 days)')).toBeInTheDocument();
    expect(await screen.findAllByText('OFF')).not.toHaveLength(0);
    expect(fetchMock).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('renders reimbursements panel and allows finance to mark selected as paid', async () => {
    let paidCalled = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/admin/reimbursements/pay') && init?.method === 'POST') {
        paidCalled = true;
        return jsonResponse({
          paidCount: 1,
          totalPaise: 120000,
          paidByAdminId: 'u2',
          method: 'UPI',
          reimbursedAt: '2026-12-19T10:00:00Z',
          entryIds: ['e1'],
        });
      }
      return jsonResponse({
        state: 'open',
        canManageAll: true,
        totalsByPerson: [
          {
            adminUserId: 'u2',
            fullName: 'Leader Arun',
            openCount: 1,
            openPaise: 120000,
            pendingCount: 0,
            pendingPaise: 0,
            paidCount: 0,
            paidPaise: 0,
          },
        ],
        items: [
          {
            id: 'e1',
            kind: 'EXPENSE',
            category: 'TAXI_JEEP',
            batchId: 'b1',
            batchCode: 'WAY-01',
            tripTitle: 'Wayanad',
            amountPaise: 120000,
            entryDate: '2026-12-19',
            note: 'Jeep fuel',
            hasReceipt: false,
            approvalStatus: 'APPROVED',
            paidByAdminId: 'u2',
            paidByName: 'Leader Arun',
            reimbursedAt: null,
            reimbursedByAdminId: null,
            reimbursedByName: null,
            reimbursementMethod: null,
            reimbursementReference: null,
            createdAt: '2026-12-19T08:00:00Z',
          },
        ],
      });
    });

    render(
      <ReimbursementsPanel
        getToken={async () => 'tok'}
        currentAdminId="u1"
        isSuperAdmin={false}
        canManageAll
      />,
    );

    const checkbox = await screen.findByRole('checkbox');
    fireEvent.click(checkbox);
    const barBtn = await screen.findByRole('button', { name: 'Mark 1 as paid' });
    fireEvent.click(barBtn);
    const confirmBtn = await screen.findByRole('button', { name: 'Confirm paid' });
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(paidCalled).toBe(true));
  });

  it('shows notification preferences with locked items always on', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/admin/notifications/preferences')) {
        return jsonResponse({
          items: [
            {
              kind: 'task.assigned',
              label: 'Task assigned to you',
              description: 'When someone gives you a task to complete.',
              locked: true,
              enabled: true,
            },
            {
              kind: 'expense_approved',
              label: 'Expense approved',
              description: 'When finance approves an expense you logged.',
              locked: false,
              enabled: true,
            },
          ],
        });
      }
      return jsonResponse({ unread: 0, items: [] });
    });

    render(
      <NotificationBell
        getToken={async () => 'tok'}
        onOpenNotification={() => undefined}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Choose what you get' }));
    expect(await screen.findByText('Always on')).toBeInTheDocument();
    expect(await screen.findByRole('switch', { name: 'Expense approved' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  const saved = {
    id: 'e1',
    kind: 'EXPENSE' as const,
    category: 'TAXI_JEEP',
    batchId: 'b1',
    amountPaise: 50000,
    entryDate: '2026-12-19',
    note: null,
    hasReceipt: false,
    paidByAdminId: 'fin',
    paidByName: 'Finance Person',
    createdAt: '2026-12-19T08:00:00Z',
    updatedAt: '2026-12-19T08:00:00Z',
  };

  it('sends the current person when "I paid this myself" is ticked', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      jsonResponse([{ id: 'me', fullName: 'Me', role: 'operations_manager' }]),
    );
    const onSubmit = vi.fn(async () => true);
    const getToken = async () => 'tok';
    render(<AdminFinanceEntryForm kinds={['EXPENSE']} isSaving={false} onSubmit={onSubmit} getToken={getToken} />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'I paid this myself' }));
    fireEvent.change(screen.getByLabelText('Amount (₹)'), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Expense' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ paidByAdminId: 'me' })));
  });

  it('keeps another person as payer when ops edits the entry', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      jsonResponse([{ id: 'me', fullName: 'Me', role: 'operations_manager' }]),
    );
    const onSubmit = vi.fn<(draft: object) => Promise<boolean>>(async () => true);
    const getToken = async () => 'tok';
    render(
      <AdminFinanceEntryForm
        kinds={['EXPENSE']}
        editing={saved as never}
        isSaving={false}
        onSubmit={onSubmit}
        getToken={getToken}
      />,
    );
    expect(await screen.findByText(/Paid personally by Finance Person/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Update entry' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('paidByAdminId');
  });

  it('says so when the staff list fails instead of dropping the payer', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => jsonResponse({ detail: 'x' }, 500));
    const getToken = async () => 'tok';
    render(<AdminFinanceEntryForm kinds={['EXPENSE']} isSaving={false} onSubmit={async () => true} getToken={getToken} />);
    expect(await screen.findByText(/Staff list did not load/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });
});
