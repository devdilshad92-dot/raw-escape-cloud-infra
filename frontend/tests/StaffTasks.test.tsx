import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { AdminTasksSection } from '../src/components/admin/AdminTasksSection';
import type { AdminBatch } from '../src/types/admin';
import type { StaffTask } from '../src/types/productivity';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const BATCHES: AdminBatch[] = [
  {
    id: 'batch-1',
    tripId: 'trip-1',
    batchCode: 'NETRA-20260501',
    startDate: '2026-05-01',
    endDate: '2026-05-03',
    priceInr: 2500,
    originalPriceInr: null,
    totalSeats: 20,
    bookedSeats: 10,
    reservedSeats: 0,
    seatsLeft: 10,
    status: 'OPEN',
    isPublished: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
];

const TASKS: StaffTask[] = [
  {
    id: 'task-1',
    title: 'Confirm jeep booking',
    details: 'Call driver by 5pm',
    status: 'OPEN',
    priority: 'HIGH',
    dueDate: '2020-01-01',
    assigneeAdminId: 'adm-1',
    assigneeName: 'Arjun',
    createdByAdminId: 'adm-1',
    createdByName: 'Arjun',
    batchId: 'batch-1',
    bookingId: null,
    completedAt: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
];

describe('AdminTasksSection', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows overdue text badge, opens linked departure, and shows assignee select only for ops', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/admin/tasks/assignees')) {
        return json([{ id: 'adm-2', fullName: 'Meera', role: 'trek_leader' }]);
      }
      if (url.includes('/api/admin/tasks')) return json(TASKS);
      return json([]);
    });

    const onOpenDeparture = vi.fn();
    render(
      <AdminTasksSection
        currentAdminId="adm-1"
        canManageAllTasks
        batches={BATCHES}
        getToken={async () => 'tok'}
        onOpenDeparture={onOpenDeparture}
      />,
    );

    expect(await screen.findByText('Confirm jeep booking')).toBeInTheDocument();
    expect(screen.getByText('Overdue')).toBeInTheDocument();

    // Linked batch opens departure
    fireEvent.click(screen.getByRole('button', { name: /Open departure.*NETRA-20260501/ }));
    expect(onOpenDeparture).toHaveBeenCalledWith('batch-1');

    // Create form has assignee select for ops
    fireEvent.click(screen.getByRole('button', { name: 'New task' }));
    expect(await screen.findByLabelText('Assignee')).toBeInTheDocument();
  });

  it('hides All scope and assignee select for non-ops roles', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json(TASKS));

    render(
      <AdminTasksSection
        currentAdminId="adm-2"
        canManageAllTasks={false}
        batches={BATCHES}
        getToken={async () => 'tok'}
      />,
    );

    await waitFor(() => expect(screen.getByText('Confirm jeep booking')).toBeInTheDocument());
    expect(screen.queryByRole('tab', { name: 'All' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'New task' }));
    expect(screen.queryByLabelText('Assignee')).toBeNull();
  });
});
