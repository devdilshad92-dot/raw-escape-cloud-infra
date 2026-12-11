import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminCatalogSection } from '../src/components/admin/AdminCatalogSection';
import { AdminTeamSection } from '../src/components/admin/AdminTeamSection';
import type { AdminRoleOption, AdminStaffMember, AdminTrip } from '../src/types/admin';
import { getAllowedTabs, getDefaultTab, getRoleCapabilities } from '../src/utils/adminRoles';
import { getAllowedWorkspaces } from '../src/utils/adminWorkspaces';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('role-gated navigation', () => {
  it('lands each role on its natural home tab', () => {
    expect(getDefaultTab('super_admin')).toBe('overview');
    expect(getDefaultTab('operations_manager')).toBe('offline');
    expect(getDefaultTab('trek_leader')).toBe('offline');
    expect(getDefaultTab('finance_manager')).toBe('money');
    expect(getDefaultTab('content_manager')).toBe('cms');
    expect(getDefaultTab('unknown_role')).toBeNull();
  });

  it('limits trek leaders to the desk, bookings and batches', () => {
    expect(getAllowedTabs('trek_leader')).toEqual(['offline', 'bookings', 'batches']);
    const workspaces = getAllowedWorkspaces(getAllowedTabs('trek_leader')).map((w) => w.key);
    expect(workspaces).toEqual(['desk', 'bookings', 'trips']);
    const caps = getRoleCapabilities('trek_leader');
    expect(caps.canToggleFieldOps).toBe(true);
    expect(caps.canRecordBalancePayments).toBe(true);
    expect(caps.canCreateOfflineBookings).toBe(true);
    expect(caps.canInitiateRefund).toBe(false);
    expect(caps.canViewIdPhotos).toBe(false);
    expect(caps.canUpdateBookingStatus).toBe(false);
    expect(caps.canViewFinance).toBe(false);
  });

  it('keeps finance out of CMS and trips, and content out of bookings and money', () => {
    const finance = getAllowedTabs('finance_manager');
    expect(finance).toContain('money');
    expect(finance).not.toContain('cms');
    expect(finance).not.toContain('catalog');
    expect(finance).not.toContain('team');
    const content = getAllowedTabs('content_manager');
    expect(content).toContain('cms');
    expect(content).not.toContain('bookings');
    expect(content).not.toContain('money');
    expect(content).not.toContain('team');
  });

  it('shows Team & Roles and trip deletion to super admin only', () => {
    for (const role of ['operations_manager', 'finance_manager', 'content_manager', 'trek_leader']) {
      expect(getAllowedTabs(role)).not.toContain('team');
      expect(getRoleCapabilities(role).canDeleteTrips).toBe(false);
    }
    expect(getAllowedTabs('super_admin')).toContain('team');
    expect(getRoleCapabilities('super_admin').canDeleteTrips).toBe(true);
    expect(getRoleCapabilities('operations_manager').canManageOverheads).toBe(false);
    expect(getRoleCapabilities('finance_manager').canManageOverheads).toBe(true);
  });
});

describe('<AdminCatalogSection> trip delete', () => {
  it('hides Delete from roles that may edit but not delete trips', () => {
    const trip = {
      id: 'trip-1',
      slug: 'netravathi-peak',
      title: 'Netravathi Peak Trek',
      locationSummary: 'Chikmagalur',
      durationLabel: '2D/1N',
      difficulty: 'Moderate',
      basePriceInr: 2599,
      originalPriceInr: null,
      coverImageUrl: null,
      categoryIds: [],
      isFeatured: false,
      isPublished: true,
    } as unknown as AdminTrip;
    render(
      <AdminCatalogSection
        categories={[]}
        trips={[trip]}
        canManageCategories
        canManageTrips
        getToken={async () => 'token'}
        onCategoriesChange={vi.fn()}
        onTripsChange={vi.fn()}
      />,
    );
    expect(screen.getAllByRole('button', { name: 'Edit' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Delete destination/ })).toBeNull();
  });
});

const ROLES: AdminRoleOption[] = [
  { slug: 'super_admin', name: 'Super Admin', description: null },
  { slug: 'operations_manager', name: 'Operations Manager', description: null },
  { slug: 'trek_leader', name: 'Trek Leader', description: null },
];

const OWNER: AdminStaffMember = {
  id: 'u-1',
  fullName: 'Owner',
  email: 'owner@rawescape.in',
  role: 'super_admin',
  roleName: 'Super Admin',
  isActive: true,
  createdAt: '2026-12-01T10:00:00Z',
  lastLoginAt: null,
};

const LEADER: AdminStaffMember = {
  ...OWNER,
  id: 'u-2',
  fullName: 'Arun',
  email: 'arun@rawescape.in',
  role: 'trek_leader',
  roleName: 'Trek Leader',
};

function mockTeamApi(extra?: (url: string, init?: RequestInit) => Response | undefined) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    const custom = extra?.(url, init);
    if (custom) return custom;
    if (url.endsWith('/api/admin/team/roles')) return jsonResponse(ROLES);
    if (url.endsWith('/api/admin/team')) return jsonResponse([OWNER, LEADER]);
    return jsonResponse({}, 404);
  });
}

describe('<AdminTeamSection>', () => {
  it('renders staff cards with role badge and status pill', async () => {
    mockTeamApi();
    render(<AdminTeamSection getToken={async () => 'token'} currentAdminId="u-1" />);
    const card = await screen.findByTestId('staff-card-arun@rawescape.in');
    expect(within(card).getAllByText('Trek Leader').length).toBeGreaterThan(0);
    expect(within(card).getByText('Active')).toBeInTheDocument();
    expect(screen.getByText('(you)')).toBeInTheDocument();
  });

  it('suspends a staff member through PATCH', async () => {
    const fetchSpy = mockTeamApi((url, init) =>
      init?.method === 'PATCH' && url.endsWith('/api/admin/team/u-2')
        ? jsonResponse({ ...LEADER, isActive: false })
        : undefined,
    );
    render(<AdminTeamSection getToken={async () => 'token'} />);
    const card = await screen.findByTestId('staff-card-arun@rawescape.in');
    fireEvent.click(within(card).getByRole('button', { name: 'Suspend' }));
    await waitFor(() => expect(within(card).getByText('Suspended')).toBeInTheDocument());
    const patch = fetchSpy.mock.calls.find(([, init]) => init?.method === 'PATCH');
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ isActive: false });
  });

  it('shows the last-super-admin refusal from the API', async () => {
    mockTeamApi((_url, init) =>
      init?.method === 'PATCH'
        ? jsonResponse(
            { detail: 'This is the last active super admin. Promote another super admin first.' },
            409,
          )
        : undefined,
    );
    render(<AdminTeamSection getToken={async () => 'token'} />);
    const card = await screen.findByTestId('staff-card-owner@rawescape.in');
    fireEvent.change(within(card).getByLabelText('Role for Owner'), {
      target: { value: 'trek_leader' },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(/last active super admin/i);
  });

  it('validates the password length before adding staff', async () => {
    const fetchSpy = mockTeamApi();
    render(<AdminTeamSection getToken={async () => 'token'} />);
    await screen.findByTestId('staff-card-owner@rawescape.in');
    fireEvent.click(screen.getByRole('button', { name: 'Add Staff Member' }));
    const form = screen.getByRole('form', { name: 'Add staff member' });
    fireEvent.change(within(form).getByLabelText('Full name'), { target: { value: 'Meera' } });
    fireEvent.change(within(form).getByLabelText('Email'), { target: { value: 'meera@rawescape.in' } });
    fireEvent.change(within(form).getByLabelText(/Temporary password/), { target: { value: 'short' } });
    fireEvent.submit(form);
    expect(await within(form).findByRole('alert')).toHaveTextContent(/at least 12/);
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });
});
