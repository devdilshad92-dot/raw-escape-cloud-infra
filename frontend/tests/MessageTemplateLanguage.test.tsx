import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import { MessageTemplatePicker } from '../src/components/admin/messaging/MessageTemplatePicker';
import { MessageTemplatesPanel } from '../src/components/admin/messaging/MessageTemplatesPanel';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const BASE = {
  kind: 'FOLLOW_UP',
  isActive: true,
  createdAt: '2026-12-21T00:00:00Z',
  updatedAt: '2026-12-21T00:00:00Z',
};
const ENGLISH = { ...BASE, id: 'tpl-en', name: 'Hello', body: 'Hi {{name}}', language: 'en' };
const MALAYALAM = {
  ...BASE,
  id: 'tpl-ml',
  name: 'നമസ്കാരം',
  body: 'നമസ്കാരം {{name}}',
  language: 'ml',
};

function renderPicker() {
  render(
    <MessageTemplatePicker
      phone="+919845011223"
      recipientLabel="Asha"
      leadId="lead-1"
      kind="FOLLOW_UP"
      vars={{ name: 'Asha' }}
      getToken={async () => 'tok'}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Message' }));
}

describe('MessageTemplatePicker languages', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('switches between English and Malayalam templates', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json([ENGLISH, MALAYALAM]));
    renderPicker();

    const select = (await screen.findByLabelText('Template')) as HTMLSelectElement;
    const group = screen.getByRole('group', { name: 'Message language' });
    expect(within(group).getByRole('button', { name: 'English' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect([...select.options].map((o) => o.value)).toEqual(['tpl-en']);
    expect(screen.getByText('Hi Asha')).toHaveAttribute('lang', 'en');

    fireEvent.click(within(group).getByRole('button', { name: 'മലയാളം' }));
    expect([...select.options].map((o) => o.value)).toEqual(['tpl-ml']);
    expect(screen.getByText('നമസ്കാരം Asha')).toHaveAttribute('lang', 'ml');
    expect(screen.getByRole('button', { name: 'Open WhatsApp' })).toBeEnabled();
  });

  it('hides the switch with one language and opens in the language that has templates', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json([MALAYALAM]));
    renderPicker();

    await screen.findByLabelText('Template');
    expect(screen.queryByRole('group', { name: 'Message language' })).not.toBeInTheDocument();
    expect(screen.getByText('നമസ്കാരം Asha')).toHaveAttribute('lang', 'ml');
  });

  it('treats templates without a language as English', async () => {
    const { language: _unused, ...legacy } = ENGLISH;
    void _unused;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json([legacy, MALAYALAM]));
    renderPicker();

    const select = (await screen.findByLabelText('Template')) as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(['tpl-en']);
  });
});

describe('MessageTemplatesPanel languages', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('saves a Malayalam template and labels it in the list', async () => {
    const bodies: unknown[] = [];
    let rows: unknown[] = [ENGLISH];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if (init?.method === 'POST') {
        const payload = JSON.parse(String(init.body));
        bodies.push(payload);
        const created = { ...BASE, id: 'tpl-new', ...payload };
        rows = [...rows, created];
        return json(created, 201);
      }
      return json(rows);
    });
    render(<MessageTemplatesPanel getToken={async () => 'tok'} />);

    fireEvent.click(await screen.findByRole('button', { name: /New template/ }));
    fireEvent.change(screen.getByLabelText('Template name'), {
      target: { value: 'Malayalam welcome' },
    });
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'ml' } });
    const body = screen.getByLabelText(/Message body/);
    expect(body).toHaveAttribute('lang', 'ml');
    fireEvent.change(body, { target: { value: 'സ്വാഗതം {{name}}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create template' }));

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ name: 'Malayalam welcome', language: 'ml' });
    expect(await screen.findByText(/· മലയാളം/)).toBeInTheDocument();
    expect(screen.getByText('സ്വാഗതം {{name}}')).toHaveAttribute('lang', 'ml');
  });
});
