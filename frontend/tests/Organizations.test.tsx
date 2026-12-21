import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { AdminOrganizationsSection } from '../src/components/admin/organizations/AdminOrganizationsSection';
import { BookingCoordinatorPanel } from '../src/components/admin/organizations/BookingCoordinatorPanel';
import { OrganizationPicker } from '../src/components/admin/organizations/OrganizationPicker';
import type { AdminBookingSummary } from '../src/types/admin';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const sjc = {
  id: 'org-1',
  name: "St Joseph's College",
  kind: 'COLLEGE',
  city: 'Kochi',
  leadCount: 1,
  quotationCount: 1,
  bookingCount: 2,
  createdAt: '2026-12-01T00:00:00Z',
};

describe('OrganizationPicker', () => {
  afterEach(() => vi.restoreAllMocks());

  it('warns about a likely duplicate before creating, then creates only when confirmed', async () => {
    const created: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/organizations/suggest')) return json([sjc]);
      if (url.endsWith('/api/admin/organizations') && init?.method === 'POST') {
        created.push(JSON.parse(String(init.body)));
        return json({ ...sjc, id: 'org-2', bookingCount: 0 }, 201);
      }
      return json([]);
    });
    const onChange = vi.fn();
    render(
      <OrganizationPicker getToken={async () => 'tok'} value={null} onChange={onChange} />,
    );
    fireEvent.change(screen.getByLabelText('Organization'), {
      target: { value: "The St Joseph's College" },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add a new organization' }));
    fireEvent.click(screen.getByRole('button', { name: /Create “The St Joseph's College”/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent('already have');
    expect(created).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Create anyway' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ id: 'org-2' })));
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ confirmNew: true, kind: 'COLLEGE' });
  });

  it('uses an existing organization from the duplicate warning', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).includes('/organizations/suggest')) return json([sjc]);
      return json([]);
    });
    const onChange = vi.fn();
    render(<OrganizationPicker getToken={async () => 'tok'} value={null} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Organization'), { target: { value: 'St Josephs' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add a new organization' }));
    fireEvent.click(screen.getByRole('button', { name: /Create/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Use St Joseph's College/ }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ id: 'org-1' }));
  });
});

describe('BookingCoordinatorPanel', () => {
  afterEach(() => vi.restoreAllMocks());

  it('saves the coordinator without touching travellers and shows a server refusal', async () => {
    const bodies: Record<string, unknown>[] = [];
    let refuse = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/organizations/org-1')) return json({ ...sjc, bookings: [], seatsBooked: 0, capturedPaise: 0, refundedPaise: 0, notes: null });
      if (url.endsWith('/bookings/bk-1/coordinator') && init?.method === 'PATCH') {
        bodies.push(JSON.parse(String(init.body)));
        if (refuse) {
          return json(
            { error: { code: 'conflict', message: "This booking's quotation belongs to a different organization." } },
            409,
          );
        }
        return json({ id: 'bk-1', coordinatorName: 'Prof Anil', organizationId: 'org-1' });
      }
      return json({});
    });
    const onUpdated = vi.fn();
    const booking = {
      id: 'bk-1',
      organizationId: 'org-1',
      coordinatorName: null,
      travelers: [],
    } as unknown as AdminBookingSummary;
    render(
      <BookingCoordinatorPanel booking={booking} getToken={async () => 'tok'} onBookingUpdated={onUpdated} />,
    );
    expect(await screen.findByText("St Joseph's College")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Coordinator name'), { target: { value: 'Prof Anil' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onUpdated).toHaveBeenCalled());
    expect(bodies[0]).toEqual({
      organizationId: 'org-1',
      coordinatorName: 'Prof Anil',
      coordinatorPhone: null,
      coordinatorEmail: null,
    });
    expect(bodies[0]).not.toHaveProperty('travelers');

    refuse = true;
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('different organization');
  });
});

describe('AdminOrganizationsSection', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows finance the totals read-only, with refunds apart from collections', async () => {
    const methods: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      methods.push(init?.method ?? 'GET');
      const url = String(input);
      if (url.endsWith('/organizations/org-1')) {
        return json({
          ...sjc,
          notes: 'Pays by NEFT',
          seatsBooked: 220,
          capturedPaise: 10000000,
          refundedPaise: 250000,
          bookings: [
            {
              id: 'bk-1',
              publicReference: 'RE-ORG1',
              status: 'CONFIRMED',
              seatCount: 220,
              tripTitle: 'Kedarkantha',
              batchCode: 'KED-01',
              startDate: '2027-01-10',
              coordinatorName: 'Prof Anil',
            },
          ],
        });
      }
      if (url.includes('/api/admin/organizations')) return json([sjc]);
      return json({});
    });
    render(<AdminOrganizationsSection getToken={async () => 'tok'} canManage={false} />);
    fireEvent.click(await screen.findByRole('button', { name: /St Joseph's College/ }));
    expect(await screen.findByText('RE-ORG1')).toBeInTheDocument();
    expect(screen.getByText('220')).toBeInTheDocument();
    expect(screen.getByText('Collected').nextSibling).toHaveTextContent('1,00,000');
    expect(screen.getByText('Refunded').nextSibling).toHaveTextContent('2,500');
    expect(screen.getByText('Pays by NEFT')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save notes' })).toBeNull();
    expect(screen.queryByLabelText('Find or add an organization')).toBeNull();
    expect(methods.every((m) => m === 'GET')).toBe(true);
  });
});

describe('OrganizationTimeline', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lists events newest first and adds a conversation note once', async () => {
    const { OrganizationTimeline } = await import('../src/components/admin/organizations/OrganizationTimeline');
    const posts: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/notes') && init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return json(
          { at: '2026-12-21T10:00:00Z', kind: 'NOTE', title: 'Phone call', detail: 'HOD agreed to 30% deposit', channel: 'CALL', adminName: 'Ops', leadId: null, quotationId: null, bookingId: null },
          201,
        );
      }
      return json([
        { at: '2026-12-20T10:00:00Z', kind: 'PAYMENT', title: 'Payment received on RE-1', detail: '₹5,000', channel: null, adminName: null, leadId: null, quotationId: null, bookingId: 'bk' },
        { at: '2026-12-01T10:00:00Z', kind: 'ENQUIRY', title: 'Enquiry via Instagram', detail: '180 people', channel: 'INSTAGRAM', adminName: null, leadId: 'l1', quotationId: null, bookingId: null },
      ]);
    });
    render(<OrganizationTimeline orgId="org-1" getToken={async () => 'tok'} canAddNotes />);
    const list = await screen.findByRole('list', { name: 'Organization timeline' });
    expect(list.querySelectorAll('li')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Channel'), { target: { value: 'CALL' } });
    fireEvent.change(screen.getByLabelText('What was said or agreed'), { target: { value: 'HOD agreed to 30% deposit' } });
    const add = screen.getByRole('button', { name: 'Add to timeline' });
    fireEvent.click(add);
    fireEvent.click(add);
    expect(await screen.findByText('HOD agreed to 30% deposit')).toBeInTheDocument();
    expect(posts).toEqual([{ channel: 'CALL', summary: 'HOD agreed to 30% deposit' }]);
    expect(list.querySelectorAll('li')[0]).toHaveTextContent('Conversation');
  });

  it('hides the note form from read-only staff', async () => {
    const { OrganizationTimeline } = await import('../src/components/admin/organizations/OrganizationTimeline');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json([]));
    render(<OrganizationTimeline orgId="org-1" getToken={async () => 'tok'} canAddNotes={false} />);
    expect(await screen.findByText('Nothing has happened with this organization yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add to timeline' })).toBeNull();
  });
});
