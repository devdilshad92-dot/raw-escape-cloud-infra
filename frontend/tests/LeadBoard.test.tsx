import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { AdminLeadsSection } from '../src/components/admin/AdminLeadsSection';
import type { AdminLead } from '../src/types/admin';
import { todayIst } from '../src/utils/batchLifecycle';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const LEAD_NEW: AdminLead = {
  id: 'lead-1',
  fullName: 'Rohan Menon',
  phone: '+919845012345',
  interestedTripSlug: 'netravathi',
  preferredMonth: 1,
  groupSize: '2-3',
  sourceChannel: 'INSTAGRAM',
  sourcePage: null,
  leadScore: 'HOT',
  status: 'NEW',
  agentNotes: null,
  assigneeAdminId: null,
  assigneeName: null,
  followUpOn: '2020-01-01', // definitely overdue
  lostReason: null,
  customerId: null,
  googleSheetSyncedAt: null,
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
};

const LEAD_QUOTED: AdminLead = {
  ...LEAD_NEW,
  id: 'lead-2',
  fullName: 'Priya Das',
  status: 'QUOTED',
  followUpOn: todayIst(),
};

describe('AdminLeadsSection pipeline & board', () => {
  afterEach(() => vi.restoreAllMocks());

  it('switches to Board view with 6 columns and shows Overdue / Today badges', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/admin/tasks/assignees')) {
        return json([{ id: 'adm-1', fullName: 'Sreejith', role: 'operations_manager' }]);
      }
      if (url.includes('/api/admin/leads')) {
        return json([LEAD_NEW, LEAD_QUOTED]);
      }
      return json([]);
    });

    render(<AdminLeadsSection getToken={async () => 'tok'} />);

    expect(await screen.findByText('Rohan Menon')).toBeInTheDocument();
    expect(screen.getAllByText('Overdue').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('Today').length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole('button', { name: 'Board' }));
    expect(screen.getByTestId('lead-board')).toBeInTheDocument();
    expect(screen.getByTestId('board-column-NEW')).toHaveTextContent('Rohan Menon');
    expect(screen.getByTestId('board-column-QUOTED')).toHaveTextContent('Priya Das');
    expect(screen.getByTestId('board-column-CONTACTED')).toBeInTheDocument();
    expect(screen.getByTestId('board-column-QUALIFIED')).toBeInTheDocument();
    expect(screen.getByTestId('board-column-CONVERTED')).toBeInTheDocument();
    expect(screen.getByTestId('board-column-CLOSED')).toBeInTheDocument();
  });

  it('asks for a required reason when moving a lead to CLOSED', async () => {
    const patches: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/tasks/assignees')) return json([]);
      if (url.endsWith('/api/admin/leads/lead-1') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body));
        patches.push(body);
        return json({ ...LEAD_NEW, ...body });
      }
      if (url.includes('/api/admin/leads')) return json([LEAD_NEW]);
      return json([]);
    });

    render(<AdminLeadsSection getToken={async () => 'tok'} />);
    await screen.findByText('Rohan Menon');

    fireEvent.change(screen.getByLabelText('Status for Rohan Menon'), {
      target: { value: 'CLOSED' },
    });

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(patches).toHaveLength(0);

    fireEvent.change(screen.getByLabelText('Lost / closed reason'), {
      target: { value: 'Date did not work' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Close lead' }));

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ status: 'CLOSED', lostReason: 'Date did not work' });
  });

  it('saves a follow-up date only when complete and keeps a note still being typed', async () => {
    const patches: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body));
        patches.push(body);
        return json({ ...LEAD_NEW, ...body });
      }
      return json(url.includes('/api/admin/leads') ? [LEAD_NEW] : []);
    });
    render(<AdminLeadsSection getToken={async () => 'tok'} />);
    await screen.findByText('Rohan Menon');

    fireEvent.change(screen.getByLabelText('Notes for Rohan Menon'), {
      target: { value: 'Half-written note' },
    });
    const date = screen.getByLabelText('Follow-up date for Rohan Menon');
    fireEvent.change(date, { target: { value: '0202-12-24' } });
    expect(patches).toHaveLength(0);
    fireEvent.change(date, { target: { value: '2026-12-24' } });

    expect(await screen.findByText('Updated Rohan Menon.')).toBeInTheDocument();
    expect(patches).toEqual([{ followUpOn: '2026-12-24' }]);
    expect(screen.getByLabelText('Notes for Rohan Menon')).toHaveValue('Half-written note');
  });

  it('saves the next action on blur, trimmed, and only when it changed', async () => {
    const patches: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body));
        patches.push(body);
        return json({ ...LEAD_NEW, ...body });
      }
      return json(url.includes('/api/admin/leads') ? [LEAD_NEW] : []);
    });
    render(<AdminLeadsSection getToken={async () => 'tok'} />);
    await screen.findByText('Rohan Menon');
    const field = screen.getByLabelText('Next action for Rohan Menon');
    fireEvent.blur(field);
    expect(patches).toHaveLength(0);
    fireEvent.change(field, { target: { value: '  Send the HOD a 2-day option ' } });
    fireEvent.blur(field);
    expect(await screen.findByText('Updated Rohan Menon.')).toBeInTheDocument();
    expect(patches).toEqual([{ nextAction: 'Send the HOD a 2-day option' }]);
  });
});
