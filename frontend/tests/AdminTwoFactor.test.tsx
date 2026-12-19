import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminTwoFactorPanel } from '../src/components/admin/AdminTwoFactorPanel';

describe('AdminTwoFactorPanel', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('runs setup, shows manual key and QR, confirms, displays recovery codes and clears them', async () => {
    let enabled = false;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/auth/two-factor') && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            enabled,
            pendingSetup: false,
            confirmedAt: enabled ? '2026-12-19T08:00:00Z' : null,
            recoveryCodesRemaining: enabled ? 10 : 0,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/admin/auth/two-factor/setup')) {
        return new Response(
          JSON.stringify({
            otpauthUri: 'otpauth://totp/Raw%20Escape:ops@rawescape.in?secret=JBSWY3DPEHPK3PXP',
            secret: 'JBSWY3DPEHPK3PXP',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/admin/auth/two-factor/confirm')) {
        enabled = true;
        return new Response(
          JSON.stringify({
            recoveryCodes: [
              'AAAA-BBBB',
              'CCCC-DDDD',
              'EEEE-FFFF',
              'GGGG-HHHH',
              'JJJJ-KKKK',
              'LLLL-MMMM',
              'NNNN-PPPP',
              'QQQQ-RRRR',
              'SSSS-TTTT',
              'UUUU-VVVV',
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(null, { status: 404 });
    });

    render(<AdminTwoFactorPanel isOpen getToken={async () => 'test-token'} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Set up two-factor' }));
    fireEvent.change(screen.getByLabelText('Current password'), {
      target: { value: 'StrongStaffPass123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn on two-factor' }));

    expect(await screen.findByText('AAAA-BBBB')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'I saved these codes' }));
    await waitFor(() => {
      expect(screen.queryByText('AAAA-BBBB')).not.toBeInTheDocument();
    });
    expect(screen.getByText('On')).toBeInTheDocument();
  });

  it('keeps one-time recovery codes on screen when the status reload fails', async () => {
    let statusCalls = 0;
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/two-factor/setup')) {
        return json({ otpauthUri: 'otpauth://totp/x?secret=ABC', secret: 'ABC' });
      }
      if (url.endsWith('/two-factor/confirm')) return json({ recoveryCodes: ['AAAA-BBBB'] });
      statusCalls += 1;
      return statusCalls === 1
        ? json({ enabled: false, pendingSetup: false, confirmedAt: null, recoveryCodesRemaining: 0 })
        : json({}, 500);
    });

    const onOtherSessionsEnded = vi.fn();
    render(
      <AdminTwoFactorPanel
        isOpen
        getToken={async () => 'test-token'}
        onOtherSessionsEnded={onOtherSessionsEnded}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Set up two-factor' }));
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.change(await screen.findByLabelText('6-digit code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn on two-factor' }));

    expect(await screen.findByText('AAAA-BBBB')).toBeInTheDocument();
    await waitFor(() => expect(statusCalls).toBe(2));
    expect(onOtherSessionsEnded).toHaveBeenCalledTimes(1);
    expect(screen.getByText('AAAA-BBBB')).toBeInTheDocument();
  });
});
