import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import { FollowUpsSection } from '../src/components/admin/insights/FollowUpsSection';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const BASE = {
  kind: 'ABANDONED_CHECKOUT',
  detail: 'Started 2 seat(s) on Netravathi Peak but did not pay',
  onDate: '2026-12-23',
  templateVars: { name: 'Nila Roy', trip: 'Netravathi Peak', date: '5 Jan', reference: 'RE-AB12' },
  lastMessagedAt: null,
};
const SILENT = {
  ...BASE,
  key: 'ABANDONED_CHECKOUT:b-1',
  name: 'Nila Roy',
  phone: '+919800000021',
  message: 'Hi Nila, your booking was not completed.',
  bookingId: 'b-1',
  canWhatsapp: false,
  consentNote: 'Did not agree to WhatsApp messages at checkout. Call or email instead.',
};
const AGREED = {
  ...BASE,
  key: 'ABANDONED_CHECKOUT:b-2',
  name: 'Ravi Nair',
  phone: '+919800000031',
  message: 'Hi Ravi, your booking for Netravathi Peak was not completed.',
  bookingId: 'b-2',
  customerId: 'c-2',
  templateVars: { name: 'Ravi Nair', trip: 'Netravathi Peak', date: '5 Jan', reference: 'RE-AB12' },
  canWhatsapp: true,
  consentNote: null,
  lastMessagedAt: '2026-12-23T10:00:00Z',
};
const MALAYALAM = {
  id: 'tpl-ml',
  name: 'ബുക്കിംഗ്',
  kind: 'FOLLOW_UP',
  body: 'നമസ്കാരം {{name}}, {{reference}}',
  language: 'ml',
  isActive: true,
  createdAt: '2026-12-21T00:00:00Z',
  updatedAt: '2026-12-21T00:00:00Z',
};

function mockApi(logStatus = 201) {
  const logs: unknown[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes('/insights/follow-ups')) return json([SILENT, AGREED]);
    if (url.includes('/waitlist')) return json([]);
    if (url.includes('/message-templates')) return json([MALAYALAM]);
    if (url.endsWith('/messages/log')) {
      logs.push(JSON.parse(String(init?.body)));
      return logStatus === 201
        ? json({ id: 'log-1' }, 201)
        : json({ error: { code: 'no_whatsapp_consent', message: 'Opted out of promotional messages.' } }, 409);
    }
    return json([]);
  });
  return logs;
}

function fakeWindow() {
  const win = { opener: {}, location: { href: '' }, close: vi.fn() };
  vi.spyOn(window, 'open').mockReturnValue(win as unknown as Window);
  return win;
}

async function card(name: string) {
  return (await screen.findByText(name)).closest('li') as HTMLElement;
}

describe('FollowUpsSection consent', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('offers a call, not WhatsApp, when there is no consent', async () => {
    mockApi();
    render(<FollowUpsSection getToken={async () => 'tok'} />);
    const silent = await card('Nila Roy');
    expect(within(silent).getByText('No WhatsApp consent')).toBeInTheDocument();
    expect(within(silent).getByText(/Call or email instead/)).toBeInTheDocument();
    expect(within(silent).getByRole('link', { name: 'Call Nila Roy' })).toHaveAttribute(
      'href',
      'tel:+919800000021',
    );
    expect(within(silent).queryByRole('button', { name: 'Message' })).not.toBeInTheDocument();
    const agreed = await card('Ravi Nair');
    expect(within(agreed).getByText(/^Messaged /)).toBeInTheDocument();
  });

  it('opens a Malayalam template and logs it as an abandoned checkout follow-up', async () => {
    const logs = mockApi();
    const win = fakeWindow();
    render(<FollowUpsSection getToken={async () => 'tok'} />);
    fireEvent.click(within(await card('Ravi Nair')).getByRole('button', { name: 'Message' }));

    const select = (await screen.findByLabelText('Template')) as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(['Suggested message']);
    expect(screen.getByText(AGREED.message)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'മലയാളം' }));
    expect(screen.getByText('നമസ്കാരം Ravi Nair, RE-AB12')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open WhatsApp' }));
    await waitFor(() => expect(logs).toHaveLength(1));
    expect(logs[0]).toEqual({
      customerId: null,
      bookingId: 'b-2',
      leadId: null,
      templateId: 'tpl-ml',
      purpose: 'ABANDONED_CHECKOUT',
    });
    await waitFor(() => expect(win.location.href).toContain('wa.me'));
  });

  it('closes WhatsApp and explains when the server refuses for consent', async () => {
    mockApi(409);
    const win = fakeWindow();
    render(<FollowUpsSection getToken={async () => 'tok'} />);
    fireEvent.click(within(await card('Ravi Nair')).getByRole('button', { name: 'Message' }));
    await screen.findByLabelText('Template');
    fireEvent.click(screen.getByRole('button', { name: 'Open WhatsApp' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Opted out of promotional messages.');
    expect(win.close).toHaveBeenCalled();
    expect(win.location.href).toBe('');
  });
});
