import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminSessionsDrawer } from '../src/components/admin/AdminSessionsDrawer';

const SAMPLE_SESSIONS = [
  {
    id: 'sess-current',
    createdAt: '2026-12-19T03:00:00Z',
    lastUsedAt: '2026-12-19T03:30:00Z',
    deviceLabel: 'Chrome on macOS',
    current: true,
  },
  {
    id: 'sess-phone',
    createdAt: '2026-12-18T10:00:00Z',
    lastUsedAt: '2026-12-18T14:20:00Z',
    deviceLabel: 'Safari on iPhone',
    current: false,
  },
];

describe('AdminSessionsDrawer', () => {
  const fetchMock = vi.fn();
  const confirmMock = vi.fn();

  const sessionFetch = (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/api/admin/auth/two-factor')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            enabled: false,
            pendingSetup: false,
            confirmedAt: null,
            recoveryCodesRemaining: 0,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    }
    return null;
  };

  beforeEach(() => {
    fetchMock.mockReset();
    confirmMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('confirm', confirmMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists active sessions, marks This device, and ends another session after confirm', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const twoFa = sessionFetch(input);
      if (twoFa) return twoFa;
      const url = String(input);
      if (url.endsWith('/api/admin/auth/sessions') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ sessions: SAMPLE_SESSIONS }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/admin/auth/sessions/sess-phone') && init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify({ error: { message: 'Unexpected request' } }), {
        status: 500,
      });
    });

    confirmMock.mockReturnValue(true);

    render(
      <AdminSessionsDrawer
        isOpen
        canViewDevops
        onClose={vi.fn()}
        getToken={async () => 'test-token'}
      />,
    );

    expect(await screen.findByText('Chrome on macOS')).toBeInTheDocument();
    expect(screen.getByText('This device')).toBeInTheDocument();
    expect(screen.getByText('Safari on iPhone')).toBeInTheDocument();

    // Only non-current sessions have an "End session" button.
    const endButtons = screen.getAllByRole('button', { name: 'End session' });
    expect(endButtons).toHaveLength(1);

    fireEvent.click(endButtons[0]);
    expect(confirmMock).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      expect(screen.queryByText('Safari on iPhone')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('status')).toHaveTextContent('Ended sign-in on Safari on iPhone.');
  });

  it('confirms before revoking all other sessions', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const twoFa = sessionFetch(input);
      if (twoFa) return twoFa;
      const url = String(input);
      if (url.endsWith('/api/admin/auth/sessions')) {
        return new Response(JSON.stringify({ sessions: SAMPLE_SESSIONS }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/admin/auth/sessions/revoke-others') && init?.method === 'POST') {
        return new Response(JSON.stringify({ revokedCount: 1 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(null, { status: 404 });
    });

    // Cancel first: no POST happens.
    confirmMock.mockReturnValueOnce(false);
    render(
      <AdminSessionsDrawer
        isOpen
        canViewDevops
        onClose={vi.fn()}
        getToken={async () => 'test-token'}
      />,
    );

    const revokeOthersBtn = await screen.findByRole('button', { name: 'Sign out other devices' });
    fireEvent.click(revokeOthersBtn);
    const revokeCalls = fetchMock.mock.calls.filter(([u]) =>
      String(u).endsWith('/api/admin/auth/sessions/revoke-others'),
    );
    expect(revokeCalls).toHaveLength(0);

    // Accept second: POST happens and current device remains.
    confirmMock.mockReturnValueOnce(true);
    fireEvent.click(revokeOthersBtn);

    await waitFor(() => {
      expect(screen.queryByText('Safari on iPhone')).not.toBeInTheDocument();
    });
    expect(screen.getByText('Chrome on macOS')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Signed out 1 other device.');
  });

  it('shows an error with Retry when loading sessions fails', async () => {
    let sessionsAttempt = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const twoFa = sessionFetch(input);
      if (twoFa) return twoFa;
      const url = String(input);
      if (url.endsWith('/api/admin/auth/sessions')) {
        if (sessionsAttempt === 0) {
          sessionsAttempt += 1;
          return new Response(JSON.stringify({ error: { message: 'Network down' } }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ sessions: [SAMPLE_SESSIONS[0]] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(null, { status: 404 });
    });

    render(
      <AdminSessionsDrawer
        isOpen
        canViewDevops
        onClose={vi.fn()}
        getToken={async () => 'test-token'}
      />,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('Network down');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Chrome on macOS')).toBeInTheDocument();
  });

  it('treats a sign-in that already ended elsewhere as done', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const twoFa = sessionFetch(input);
      if (twoFa) return twoFa;
      return init?.method === 'DELETE'
        ? new Response(JSON.stringify({ error: { code: 'not_found', message: 'Session not found.' } }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          })
        : new Response(JSON.stringify({ sessions: SAMPLE_SESSIONS }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
    });
    confirmMock.mockReturnValue(true);
    render(<AdminSessionsDrawer isOpen canViewDevops onClose={vi.fn()} getToken={async () => 'test-token'} />);

    fireEvent.click(await screen.findByRole('button', { name: 'End session' }));

    expect(await screen.findByText(/had already ended/)).toBeInTheDocument();
    expect(screen.queryByText('Safari on iPhone')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('hides the active-devices section and never fetches sessions without the platform flag', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const twoFa = sessionFetch(input);
      if (twoFa) return twoFa;
      return new Response(JSON.stringify({ sessions: SAMPLE_SESSIONS }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(<AdminSessionsDrawer isOpen onClose={vi.fn()} getToken={async () => 'test-token'} />);

    // Password and two-factor still render; the active-devices list does not.
    expect(await screen.findByRole('heading', { name: 'Password' })).toBeInTheDocument();
    expect(screen.queryByText('Active devices')).not.toBeInTheDocument();
    expect(screen.queryByText('Chrome on macOS')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Sign out other devices' }),
    ).not.toBeInTheDocument();

    // The sessions endpoint is never called.
    const calledSessions = fetchMock.mock.calls.some(([input]) =>
      String(input).endsWith('/api/admin/auth/sessions'),
    );
    expect(calledSessions).toBe(false);
  });
});
