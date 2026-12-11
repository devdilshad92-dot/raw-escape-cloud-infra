import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { AppRoutes } from '../src/App';
import type { AdminTokenPayload } from '../src/types/admin';

describe('Mobile admin section switcher', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens the slide-over navigation drawer and switches AdminDashboardPage tabs cleanly', async () => {
    const authPayload: AdminTokenPayload = {
      accessToken: 'tok-super',
      tokenType: 'bearer',
      expiresIn: 900,
      admin: {
        id: 'admin-1',
        email: 'admin@rawescape.in',
        fullName: 'Root Admin',
        role: 'super_admin',
        permissions: ['*'],
        lastLoginAt: '2026-12-09T10:00:00Z',
      },
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/admin/auth/refresh')) {
        return new Response(JSON.stringify(authPayload), { status: 200 });
      }
      if (url.endsWith('/api/admin/settings')) {
        return new Response(
          JSON.stringify({
            id: 1,
            siteTitle: 'Raw Escape',
            tagline: 'Tours & Expeditions',
            footerSummary: 'Footer',
            socialLinks: [],
            sectionsConfig: [],
            trustBadges: [],
            updatedAt: '2026-12-09T10:00:00Z',
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/system/telemetry')) {
        return new Response(
          JSON.stringify({
            service: 'raw-escape-api',
            version: '1.0.0',
            environment: 'test',
            databaseStatus: 'connected',
            databaseLatencyMs: 2,
            s3PublicConfigured: false,
            s3PrivateConfigured: false,
            activeReservationsCount: 0,
            confirmedBookingsCount: 0,
            checkedAt: '2026-12-09T10:00:00Z',
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    render(
      <MotionConfig reducedMotion="user">
        <MemoryRouter initialEntries={['/admin/dashboard']}>
          <AppRoutes />
        </MemoryRouter>
      </MotionConfig>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Open admin navigation' }));
    const drawer = await screen.findByRole('dialog', { name: 'Admin navigation' });

    fireEvent.click(within(drawer).getByRole('button', { name: 'Website & System' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Admin navigation' })).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Community Inbox' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Q&A' }));
    expect(await screen.findByTestId('admin-questions-section')).toBeInTheDocument();
  });
});
