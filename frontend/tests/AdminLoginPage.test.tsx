import { fireEvent, render, screen } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { AppRoutes } from '../src/App';
import type { AdminTokenPayload } from '../src/types/admin';
import type { SiteSettings } from '../src/types/landing';

const MOCK_SETTINGS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: 'Tours & Expeditions',
  footerSummary: 'Raw Escape Tours & Expeditions',
  whatsappUrl: null,
  socialLinks: [],
};

const MOCK_TOKEN_PAYLOAD: AdminTokenPayload = {
  accessToken: 'jwt-access-token-memory-only',
  tokenType: 'bearer',
  expiresIn: 900,
  admin: {
    id: 'admin-1',
    email: 'ops@rawescape.in',
    fullName: 'Ops Lead',
    role: 'operations_manager',
    permissions: ['trips:write', 'batches:write', 'bookings:read'],
    lastLoginAt: '2026-12-08T12:00:00Z',
  },
};

function renderAt(path: string) {
  return render(
    <MotionConfig reducedMotion="user">
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </MotionConfig>,
  );
}

describe('AdminLoginPage & RequireAdmin', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('validates login fields, toggles password visibility, and surfaces HTTP 429 rate-limit errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.endsWith('/api/admin/auth/refresh')) {
        return new Response('Unauthorized', { status: 401 });
      }
      if (url.endsWith('/api/admin/auth/login')) {
        return new Response(
          JSON.stringify({ detail: 'Too many authentication attempts.' }),
          { status: 429 },
        );
      }
      return new Response('{}', { status: 200 });
    });

    renderAt('/admin/login');

    expect(await screen.findByRole('heading', { name: 'Raw Escape CMS' })).toBeInTheDocument();

    const emailInput = screen.getByLabelText('Admin Email');
    const passwordInput = screen.getByPlaceholderText('Enter password');
    expect(passwordInput).toHaveAttribute('type', 'password');

    // Toggle password visibility
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(passwordInput).toHaveAttribute('type', 'text');

    // Validation on blank form
    fireEvent.click(screen.getByRole('button', { name: 'Sign In to CMS' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/valid administrator email/i);

    fireEvent.change(emailInput, { target: { value: 'ops@rawescape.in' } });
    fireEvent.change(passwordInput, { target: { value: 'short' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In to CMS' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/at least 8 characters/i);

    // Trigger 429 rate limit
    fireEvent.change(passwordInput, { target: { value: 'StrongPass123!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In to CMS' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/too many authentication attempts/i);
  });

  it('asks for a second step, keeps it open on a wrong code, and restarts when it expired', async () => {
    const codes: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.endsWith('/api/admin/auth/login')) {
        return new Response(
          JSON.stringify({ twoFactorRequired: true, challengeToken: 'challenge-in-memory' }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/admin/auth/login/two-factor')) {
        codes.push((JSON.parse(String(init?.body)) as { code: string }).code);
        const message =
          codes.length === 1
            ? 'Invalid verification code.'
            : 'Your sign-in challenge expired. Please start again.';
        return new Response(JSON.stringify({ error: { message } }), { status: 401 });
      }
      return new Response('Unauthorized', { status: 401 });
    });

    renderAt('/admin/login');
    fireEvent.change(await screen.findByLabelText('Admin Email'), {
      target: { value: 'ops@rawescape.in' },
    });
    fireEvent.change(screen.getByPlaceholderText('Enter password'), {
      target: { value: 'StrongPass123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In to CMS' }));

    fireEvent.change(await screen.findByLabelText('Verification code'), {
      target: { value: '111111' },
    });
    expect(screen.queryByPlaceholderText('Enter password')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Verify & Sign In' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid verification code/i);

    fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: '222222' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify & Sign In' }));
    expect(await screen.findByPlaceholderText('Enter password')).toHaveValue('');
    expect(screen.getByRole('alert')).toHaveTextContent(/expired/i);
    expect(codes).toEqual(['111111', '222222']);
    expect(window.localStorage.length + window.sessionStorage.length).toBe(0);
  });

  it('signs in using HttpOnly cookie flow without browser storage and redirects to /admin/dashboard', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.endsWith('/api/admin/auth/refresh')) {
        return new Response('Unauthorized', { status: 401 });
      }
      if (url.endsWith('/api/admin/auth/login')) {
        return new Response(JSON.stringify(MOCK_TOKEN_PAYLOAD), { status: 200 });
      }
      if (url.endsWith('/api/admin/auth/logout')) {
        return new Response(null, { status: 204 });
      }
      if (url.includes('/api/system/telemetry')) {
        return new Response(
          JSON.stringify({
            appEnv: 'test',
            version: '0.1.0',
            uptimeSeconds: 42,
            databaseStatus: 'connected',
            dbLatencyMs: 2.1,
            s3PublicConfigured: true,
            s3PrivateConfigured: true,
            activeReservationsCount: 0,
            confirmedBookingsCount: 0,
            checkedAt: '2026-12-08T12:00:00Z',
          }),
          { status: 200 },
        );
      }
      if (
        url.includes('/api/admin/categories') ||
        url.includes('/api/admin/trips') ||
        url.includes('/api/admin/batches') ||
        url.includes('/api/admin/bookings')
      ) {
        return new Response('[]', { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });

    renderAt('/admin/login');

    fireEvent.change(screen.getByLabelText('Admin Email'), {
      target: { value: 'ops@rawescape.in' },
    });
    fireEvent.change(screen.getByPlaceholderText('Enter password'), {
      target: { value: 'StrongPass123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In to CMS' }));

    expect(
      await screen.findByRole('heading', { name: 'Operations & CMS Console' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Ops Lead \(operations_manager\)/)).toBeInTheDocument();

    // Verify credentials: 'include' and zero tokens written to Web Storage
    const loginCall = fetchSpy.mock.calls.find(([url]) =>
      String(url).endsWith('/api/admin/auth/login'),
    );
    expect(loginCall?.[1]?.credentials).toBe('include');
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);

    // Sign out clears session and returns to login screen
    const signOutButtons = screen.getAllByRole('button', { name: 'Sign Out' });
    fireEvent.click(signOutButtons[0]);
    expect(await screen.findByRole('heading', { name: 'Raw Escape CMS' })).toBeInTheDocument();
  });

  it('redirects unauthenticated visitors from /admin/dashboard to /admin/login', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.endsWith('/api/admin/auth/refresh')) {
        return new Response('Unauthorized', { status: 401 });
      }
      return new Response('{}', { status: 200 });
    });

    renderAt('/admin/dashboard');

    expect(await screen.findByRole('heading', { name: 'Raw Escape CMS' })).toBeInTheDocument();
  });
  it('marks and focuses the invalid login field', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.endsWith('/api/admin/auth/refresh')) {
        return new Response('Unauthorized', { status: 401 });
      }
      return new Response('{}', { status: 200 });
    });

    renderAt('/admin/login');
    await screen.findByRole('heading', { name: 'Raw Escape CMS' });

    const emailInput = screen.getByLabelText('Admin Email');
    const passwordInput = screen.getByPlaceholderText('Enter password');
    fireEvent.change(emailInput, { target: { value: 'ops@rawescape.in' } });
    fireEvent.change(passwordInput, { target: { value: 'short' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/at least 8 characters/);
    expect(passwordInput).toHaveAttribute('aria-invalid', 'true');
    expect(passwordInput).toHaveAttribute('aria-describedby', 'admin-login-error');
    expect(passwordInput).toHaveFocus();
    expect(emailInput).toHaveAttribute('aria-invalid', 'false');
  });
});

