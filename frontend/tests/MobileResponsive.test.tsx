import { fireEvent, render, screen } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { AppRoutes } from '../src/App';
import { Navbar } from '../src/components/landing/Navbar';
import type { AdminTokenPayload } from '../src/types/admin';
import type { PublicServiceStatus, SiteSettings } from '../src/types/landing';

const MOCK_SETTINGS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: 'Tours & Expeditions',
  footerSummary: 'Raw Escape Tours & Expeditions',
  whatsappUrl: 'https://wa.me/910000000000',
  socialLinks: [],
};

const OPERATIONAL_STATUS: PublicServiceStatus = {
  state: 'operational',
  summary: 'All systems nominal',
  lastCheckedAt: '2026-12-09T12:00:00Z',
};

describe('Mobile-First Responsive Navigation & Admin Switcher', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('toggles mobile hamburger menu, closes on Escape / outside click, and wires WhatsApp + Status', () => {
    const onOpenStatusDrawer = vi.fn();
    const onSelectCategory = vi.fn();

    render(
      <MemoryRouter>
        <div>
          <Navbar
            siteSettings={MOCK_SETTINGS}
            categories={[{ id: 'cat-1', slug: 'weekend', label: 'Weekend Treks' }]}
            serviceStatus={OPERATIONAL_STATUS}
            onSelectCategory={onSelectCategory}
            onOpenStatusDrawer={onOpenStatusDrawer}
          />
          <button type="button">Outside Element</button>
        </div>
      </MemoryRouter>,
    );

    const toggle = screen.getByRole('button', { name: 'Toggle navigation menu' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('mobile-nav-drawer')).not.toBeInTheDocument();

    // Open mobile menu
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const drawer = screen.getByTestId('mobile-nav-drawer');
    expect(drawer).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Chat on WhatsApp' })).toHaveAttribute(
      'href',
      'https://wa.me/910000000000',
    );

    // Close on Escape
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('mobile-nav-drawer')).not.toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    // Re-open and close on outside click
    fireEvent.click(toggle);
    expect(screen.getByTestId('mobile-nav-drawer')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Outside Element' }));
    expect(screen.queryByTestId('mobile-nav-drawer')).not.toBeInTheDocument();

    // Re-open and tap Service Status
    fireEvent.click(toggle);
    const drawerButtons = screen
      .getByTestId('mobile-nav-drawer')
      .querySelectorAll('button');
    fireEvent.click(drawerButtons[0]);
    expect(onOpenStatusDrawer).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('mobile-nav-drawer')).not.toBeInTheDocument();
  });

  it('renders mobile <select> section switcher and switches AdminDashboardPage tabs cleanly', async () => {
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

    const switcher = await screen.findByLabelText('Select admin section');
    expect(switcher).toBeInTheDocument();

    fireEvent.change(switcher, { target: { value: 'questions' } });
    expect(await screen.findByTestId('admin-questions-section')).toBeInTheDocument();
  });
});
