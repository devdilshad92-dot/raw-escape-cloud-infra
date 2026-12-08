import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminWaitlistSection } from '../src/components/admin/AdminWaitlistSection';
import { WaitlistForm } from '../src/components/destinations/WaitlistForm';
import type { AdminWaitlistEntry } from '../src/types/admin';
import type { BatchAvailability } from '../src/types/landing';
import { getAllowedTabs } from '../src/utils/adminRoles';
import { describeWaitlistStatus } from '../src/utils/waitlistStatus';

const SOLD_OUT: BatchAvailability = {
  id: 'batch-full',
  tripId: 'trip-1',
  batchCode: 'Batch #37',
  startDate: '2026-12-12',
  endDate: '2026-12-13',
  priceInr: 2599,
  priceFormatted: '₹2,599',
  totalSeats: 20,
  bookedSeats: 20,
  reservedSeats: 0,
  seatsFilled: 20,
  seatsLeft: 0,
  status: 'FULL',
};

const ENTRY: AdminWaitlistEntry = {
  id: 'w1',
  batchId: 'batch-full',
  batchCode: 'Batch #37',
  tripTitle: 'Netravathi Peak Trek',
  startDate: '2026-12-12',
  seatsLeft: 0,
  name: 'Rahul K',
  email: 'rahul@example.com',
  phone: '+919811111111',
  seatsRequested: 2,
  whatsappOptIn: true,
  notifiedAt: null,
  notificationStatus: null,
  createdAt: '2026-12-01T10:00:00Z',
};

const getToken = vi.fn(async () => 'token');

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('<WaitlistForm>', () => {
  function fill() {
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: ' Rahul K ' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'rahul@example.com' } });
    fireEvent.change(screen.getByLabelText('Phone (WhatsApp)'), {
      target: { value: '+919811111111' },
    });
    fireEvent.change(screen.getByLabelText('Seats needed'), { target: { value: '2' } });
  }

  it('joins the waitlist and confirms without promising seats', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsonResponse({ batchId: 'batch-full', seatsRequested: 2, joined: true }, 201));
    render(<WaitlistForm batch={SOLD_OUT} batchLabel="Batch #37" />);

    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Join Waitlist' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      /if 2 seats open up on Batch #37.*whoever books first/,
    );
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toContain('/api/public/batches/batch-full/waitlist');
    expect(JSON.parse(String(init?.body))).toEqual({
      name: 'Rahul K',
      email: 'rahul@example.com',
      phone: '+919811111111',
      seatsRequested: 2,
      whatsappOptIn: true,
    });
  });

  it('validates locally and shows server errors', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(
        {
          error: {
            code: 'conflict',
            message: 'Seats are available for this departure. Please book directly.',
          },
        },
        409,
      ),
    );
    render(<WaitlistForm batch={SOLD_OUT} batchLabel="Batch #37" />);

    fireEvent.click(screen.getByRole('button', { name: 'Join Waitlist' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter your full name.');
    expect(fetchSpy).not.toHaveBeenCalled();

    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Join Waitlist' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Please book directly.');
  });
});

describe('waitlist admin', () => {
  it('describes notification outcomes in plain language', () => {
    expect(describeWaitlistStatus(ENTRY)).toBe('Waiting');
    const notified = { ...ENTRY, notifiedAt: '2026-12-09T10:00:00Z' };
    expect(describeWaitlistStatus({ ...notified, notificationStatus: 'sent:whatsapp' })).toBe(
      'Notified on WhatsApp',
    );
    expect(
      describeWaitlistStatus({ ...notified, notificationStatus: 'skipped:whatsapp_unconfigured' }),
    ).toMatch(/contact manually/);
    expect(describeWaitlistStatus({ ...notified, notificationStatus: 'failed' })).toMatch(
      /contact manually/,
    );
  });

  it('is an operations tab', () => {
    expect(getAllowedTabs('operations_manager')).toContain('waitlist');
    expect(getAllowedTabs('super_admin')).toContain('waitlist');
    expect(getAllowedTabs('finance_manager')).not.toContain('waitlist');
    expect(getAllowedTabs('content_manager')).not.toContain('waitlist');
  });

  it('groups entries by batch with counts and removes an entry', async () => {
    const second: AdminWaitlistEntry = {
      ...ENTRY,
      id: 'w2',
      name: 'Meera N',
      email: 'meera@example.com',
      seatsRequested: 1,
      notifiedAt: '2026-12-09T10:00:00Z',
      notificationStatus: 'sent:whatsapp',
    };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) =>
      init?.method === 'DELETE' ? jsonResponse(null, 204) : jsonResponse([ENTRY, second]),
    );
    render(<AdminWaitlistSection getToken={getToken} />);

    expect(await screen.findByText(/2 waiting · 3 seats wanted · 0 free now/)).toBeInTheDocument();
    const meeraRow = screen.getByText('Meera N').closest('tr') as HTMLElement;
    expect(within(meeraRow).getByText('Notified on WhatsApp')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Rahul K from waitlist' }));
    expect(
      await screen.findByText('Removed Rahul K from the Batch #37 waitlist.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Rahul K')).not.toBeInTheDocument();
    const deleteCall = fetchSpy.mock.calls.find(([, init]) => init?.method === 'DELETE');
    expect(String(deleteCall?.[0])).toContain('/api/admin/waitlist/w1');
  });

  it('shows the empty state', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse([]));
    render(<AdminWaitlistSection getToken={getToken} />);
    expect(await screen.findByText('Nobody is on a waitlist right now.')).toBeInTheDocument();
  });
});
