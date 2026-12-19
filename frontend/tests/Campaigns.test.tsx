import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { AdminCampaignsSection } from '../src/components/admin/campaigns/AdminCampaignsSection';
import { MessageTemplatePicker } from '../src/components/admin/messaging/MessageTemplatePicker';
import type { AdminTrip } from '../src/types/admin';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function fakeWindow() {
  const win = { opener: {}, location: { href: '' }, close: vi.fn() };
  const openSpy = vi.spyOn(window, 'open').mockReturnValue(win as unknown as Window);
  return { win, openSpy };
}

const CAMPAIGN = {
  id: 'camp-1',
  name: 'Winter Alumni',
  segment: { tags: [], lastTripBefore: null, lastTripAfter: null, tripIds: [], minCompletedTrips: null },
  templateId: 'tpl-1',
  status: 'ACTIVE',
  recipientCount: 1,
  openedCount: 0,
  createdBy: null,
  createdAt: '2026-12-19T00:00:00Z',
  updatedAt: '2026-12-19T00:00:00Z',
};
const TEMPLATE = {
  id: 'tpl-1',
  name: 'Winter Promo',
  kind: 'CAMPAIGN',
  body: 'Hi {{name}} {{link}}',
  isActive: true,
  createdAt: '2026-12-19T00:00:00Z',
  updatedAt: '2026-12-19T00:00:00Z',
};
const RECIPIENT = {
  customerId: 'cust-1',
  fullName: 'Asha Menon',
  phone: '+919845011223',
  tags: [],
  tripsCompleted: 2,
  lastTripDate: null,
  opened: false,
  openedAt: null,
  optOutUrl: 'https://rawescape.in/unsubscribe#tok123',
};

/** Campaign API with one campaign; options change the parts each test cares about. */
function mockApi({ status = 'ACTIVE', templates = [TEMPLATE] as unknown[], logStatus = 201 } = {}) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes('/recipients')) {
      return json({ items: [RECIPIENT], total: 1, openedTotal: 0, page: 1, pageSize: 25 });
    }
    if (url.includes('/message-templates')) return json(templates);
    if (url.endsWith('/messages/log')) {
      return json(
        logStatus === 201 ? { id: 'log-1' } : { error: { message: 'This customer has opted out.' } },
        logStatus,
      );
    }
    if (url.endsWith('/preview')) return json({ error: { message: 'down' } }, 500);
    return json([{ ...CAMPAIGN, status }]);
  });
}

const TRIPS = [{ id: 'trip-1', slug: 'netravathi', title: 'Netravathi Peak' }] as AdminTrip[];

describe('AdminCampaignsSection', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows honest manual notice, lists recipients, opens wa.me and logs OPENED', async () => {
    const { win, openSpy } = fakeWindow();
    const loggedBodies: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/admin/campaigns') && (!init?.method || init.method === 'GET')) {
        return json([
          {
            id: 'camp-1',
            name: 'Winter Alumni',
            segment: { tags: ['VIP'], lastTripBefore: null, lastTripAfter: null, tripIds: [], minCompletedTrips: null },
            templateId: 'tpl-1',
            status: 'ACTIVE',
            recipientCount: 1,
            openedCount: 0,
            createdBy: null,
            createdAt: '2026-12-19T00:00:00Z',
            updatedAt: '2026-12-19T00:00:00Z',
          },
        ]);
      }
      if (url.includes('/api/admin/message-templates')) {
        return json([
          {
            id: 'tpl-1',
            name: 'Winter Promo',
            kind: 'CAMPAIGN',
            body: 'Hi {{name}}, join our next trek! Opt out: {{link}}',
            isActive: true,
            createdAt: '2026-12-19T00:00:00Z',
            updatedAt: '2026-12-19T00:00:00Z',
          },
        ]);
      }
      if (url.includes('/api/admin/campaigns/camp-1/recipients')) {
        return json({
          items: [
            {
              customerId: 'cust-1',
              fullName: 'Asha Menon',
              phone: '+919845011223',
              tags: ['VIP'],
              tripsCompleted: 2,
              lastTripDate: '2026-10-01',
              opened: false,
              openedAt: null,
              optOutUrl: 'https://rawescape.in/unsubscribe#tok123',
            },
          ],
          total: 1,
          openedTotal: 0,
          page: 1,
          pageSize: 25,
        });
      }
      if (url.endsWith('/api/admin/messages/log') && init?.method === 'POST') {
        loggedBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return json({
          id: 'log-1',
          channel: 'WHATSAPP_MANUAL',
          status: 'OPENED',
          createdAt: '2026-12-19T00:00:00Z',
        }, 201);
      }
      return json({ detail: 'not found' }, 404);
    });

    render(<AdminCampaignsSection trips={TRIPS} getToken={async () => 'token-123'} />);

    expect(
      await screen.findByText(/Messages are sent by hand via WhatsApp/i),
    ).toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: /Open recipient list/i }));

    expect(await screen.findByText('Asha Menon')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Open WhatsApp/i }));

    // The blank window opens inside the click; WhatsApp loads only once the message is recorded.
    expect(openSpy).toHaveBeenCalledWith('', '_blank');
    expect(win.location.href).toBe('');
    await waitFor(() => expect(win.location.href).not.toBe(''));
    const openedUrl = win.location.href;
    expect(openedUrl).toContain('https://wa.me/919845011223');
    expect(openedUrl).toContain(encodeURIComponent('https://rawescape.in/unsubscribe#tok123'));

    await waitFor(() => {
      expect(loggedBodies).toHaveLength(1);
      expect(loggedBodies[0]).toMatchObject({
        customerId: 'cust-1',
        templateId: 'tpl-1',
        campaignId: 'camp-1',
      });
    });
    expect(await screen.findByText('Opened')).toBeInTheDocument();
  });

  it('closes the window and says why when the customer has opted out', async () => {
    const { win } = fakeWindow();
    mockApi({ logStatus: 409 });
    render(<AdminCampaignsSection trips={TRIPS} getToken={async () => 'token-123'} />);
    fireEvent.click(await screen.findByRole('button', { name: /Open recipient list/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Open WhatsApp/i }));
    expect(await screen.findByText('This customer has opted out.')).toBeInTheDocument();
    expect(win.close).toHaveBeenCalled();
    expect(win.location.href).toBe('');
  });

  it.each([
    ['a draft campaign', { status: 'DRAFT' }, /Set this campaign to Active/],
    ['a paused template', { templates: [] }, /no active template/],
  ])('does not send from %s', async (_name, options, reason) => {
    mockApi(options);
    render(<AdminCampaignsSection trips={TRIPS} getToken={async () => 'token-123'} />);
    fireEvent.click(await screen.findByRole('button', { name: /Open recipient list/i }));
    expect(await screen.findByRole('button', { name: /Open WhatsApp/i })).toBeDisabled();
    expect(screen.getByText(reason)).toBeInTheDocument();
  });

  it('requires a template and never shows a failed count as zero', async () => {
    const fetchMock = mockApi({ templates: [] });
    render(<AdminCampaignsSection trips={TRIPS} getToken={async () => 'token-123'} />);
    await screen.findByText('Winter Alumni');
    fireEvent.click(screen.getByRole('button', { name: /New campaign/i }));
    expect(await screen.findByText(/could not be counted/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Campaign name'), { target: { value: 'Monsoon' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create campaign' }));
    expect(screen.getByText('Choose a campaign template.')).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/campaigns') && init?.method === 'POST'),
    ).toBe(false);
  });
});

describe('MessageTemplatePicker', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hides campaign templates and blocks text with a missing value', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      json([
        TEMPLATE,
        { ...TEMPLATE, id: 'tpl-2', name: 'Reminder', kind: 'DEPARTURE', body: 'See you on {{date}}' },
        { ...TEMPLATE, id: 'tpl-3', name: 'Hello', kind: 'FOLLOW_UP', body: 'Hi {{name}}' },
      ]),
    );
    render(
      <MessageTemplatePicker
        phone="+919845011223"
        recipientLabel="Asha"
        leadId="lead-1"
        kind="FOLLOW_UP"
        vars={{ name: 'Asha', trip: '' }}
        getToken={async () => 'tok'}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Message' }));
    const select = (await screen.findByLabelText('Template')) as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'Hello (Follow-up)',
      'Reminder (Departure)',
    ]);
    expect(screen.getByText('Hi Asha')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open WhatsApp' })).toBeEnabled();

    fireEvent.change(select, { target: { value: 'tpl-2' } });
    expect(screen.getByRole('alert')).toHaveTextContent('No value here for {{date}}');
    expect(screen.getByRole('button', { name: 'Open WhatsApp' })).toBeDisabled();
  });
});
