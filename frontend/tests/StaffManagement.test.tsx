import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminBatchesSection } from '../src/components/admin/AdminBatchesSection';
import { AdminTeamSection } from '../src/components/admin/AdminTeamSection';
import type {
  AdminBatch,
  AdminRoleOption,
  AdminStaffMember,
  AdminTrip,
  StaffPayrollResponse,
} from '../src/types/admin';
import { getAllowedTabs, getRoleCapabilities } from '../src/utils/adminRoles';
import {
  buildWhatsAppInvite,
  compensationSummary,
  paiseToInrInput,
  roleDefaultFor,
  validateInrInput,
} from '../src/utils/staffTeam';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

const ROLES: AdminRoleOption[] = [
  { slug: 'super_admin', name: 'Super Admin', description: null },
  { slug: 'operations_manager', name: 'Operations Manager', description: null },
  { slug: 'trek_leader', name: 'Trek Leader', description: null },
];

const BASE: AdminStaffMember = {
  id: 'u-1',
  fullName: 'Owner',
  email: 'owner@rawescape.in',
  role: 'super_admin',
  roleName: 'Super Admin',
  isActive: true,
  createdAt: '2026-12-01T10:00:00Z',
  lastLoginAt: null,
  phone: null,
  bloodGroup: null,
  emergencyContactName: null,
  emergencyContactPhone: null,
  certificationNote: null,
  payType: 'monthly_salary',
  monthlySalaryPaise: 0,
  perTripFeePaise: 0,
  referralCommissionPerSeatPaise: 0,
  upiId: null,
  permissionOverrides: {},
};

const LEADER: AdminStaffMember = {
  ...BASE,
  id: 'u-2',
  fullName: 'Arun Leader',
  email: 'arun@rawescape.in',
  role: 'trek_leader',
  roleName: 'Trek Leader',
  phone: '+919847012345',
  payType: 'hybrid',
  monthlySalaryPaise: 1_500_000,
  referralCommissionPerSeatPaise: 20_000,
  upiId: 'arun@okhdfcbank',
};

function payroll(paid: boolean): StaffPayrollResponse {
  return {
    month: '2026-12',
    totalDuePaise: paid ? 0 : 1_600_000,
    totalPaidPaise: paid ? 1_600_000 : 0,
    lines: [
      {
        staffId: 'u-2',
        fullName: 'Arun Leader',
        role: 'trek_leader',
        isActive: true,
        payType: 'hybrid',
        upiId: 'arun@okhdfcbank',
        baseSalaryPaise: 1_500_000,
        tripCount: 0,
        tripFeesPaise: 0,
        referredBookingsCount: 2,
        referredSeatsCount: 5,
        earnedCommissionPaise: 100_000,
        totalPaise: 1_600_000,
        payout: paid
          ? { id: 'p-1', totalPaise: 1_600_000, financeEntryId: 'f-1', recordedAt: '2026-12-12T10:00:00Z' }
          : null,
      },
    ],
  };
}

function mockTeamApi(extra?: (url: string, init?: RequestInit) => Response | undefined) {
  let paid = false;
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    const custom = extra?.(url, init);
    if (custom) return custom;
    if (url.includes('/payouts') && init?.method === 'POST') {
      paid = true;
      return jsonResponse(payroll(true).lines[0], 201);
    }
    if (url.includes('/api/admin/team/payroll')) return jsonResponse(payroll(paid));
    if (url.endsWith('/api/admin/team/roles')) return jsonResponse(ROLES);
    if (url.endsWith('/api/admin/team')) return jsonResponse([BASE, LEADER]);
    return jsonResponse({}, 404);
  });
}

describe('staff helpers', () => {
  it('summarises pay by pay type', () => {
    expect(compensationSummary(LEADER)).toBe('₹15,000/mo + ₹200/seat');
    expect(compensationSummary({ ...LEADER, payType: 'commission_only' })).toBe('₹200/seat');
    expect(compensationSummary(BASE)).toBe('No pay set');
    expect(paiseToInrInput(150_050)).toBe('1500.50');
    expect(paiseToInrInput(0)).toBe('');
    expect(validateInrInput('15000')).toBeNull();
    expect(validateInrInput('10.001')).not.toBeNull();
  });

  it('builds a WhatsApp invite only when a phone exists', () => {
    const link = buildWhatsAppInvite(LEADER, 'Trek Leader', 'https://x.test/admin/login', 'Raw Escape');
    expect(link).toMatch(/^https:\/\/wa\.me\/919847012345\?text=/);
    expect(decodeURIComponent(link ?? '')).toContain('the Raw Escape admin team as Trek Leader');
    expect(decodeURIComponent(link ?? '')).not.toMatch(/password:/i);
    expect(buildWhatsAppInvite(BASE, 'Super Admin', 'x')).toBeNull();
  });
});

describe('permission overrides in the UI', () => {
  it('grant and revoke capabilities on top of the role', () => {
    const ops = getRoleCapabilities('operations_manager', { can_view_id_photos: false });
    expect(ops.canViewIdPhotos).toBe(false);
    const leader = getRoleCapabilities('trek_leader', { can_manage_batches: true });
    expect(leader.canManageBatches).toBe(true);
    const content = getRoleCapabilities('content_manager', { can_edit_cms: false });
    expect(content.canManageSettings).toBe(false);
    expect(getAllowedTabs('content_manager', { can_edit_cms: false })).not.toContain('cms');
    expect(getAllowedTabs('trek_leader', { can_manage_expenses: true })).toContain('money');
    // Super admins cannot be narrowed.
    expect(getRoleCapabilities('super_admin', { can_issue_refunds: false }).canInitiateRefund).toBe(true);
    expect(roleDefaultFor('finance_manager', 'can_issue_refunds')).toBe(true);
    expect(roleDefaultFor('trek_leader', 'can_view_id_photos')).toBe(false);
  });
});

describe('<AdminTeamSection>', () => {
  it('shows phone, pay pill, referral stats and payout on each card', async () => {
    mockTeamApi();
    render(<AdminTeamSection getToken={async () => 'token'} currentAdminId="u-1" siteTitle="Raw Escape" />);
    const card = await screen.findByTestId('staff-card-arun@rawescape.in');
    expect(within(card).getByText('+919847012345')).toBeInTheDocument();
    expect(within(card).getByText('₹15,000/mo + ₹200/seat')).toBeInTheDocument();
    expect(await within(card).findByText('5')).toBeInTheDocument();
    expect(within(card).getByTestId('payout-arun@rawescape.in')).toHaveTextContent('Due ₹16,000');
    expect(within(card).getByRole('link', { name: 'Send Invite on WhatsApp' })).toHaveAttribute(
      'href',
      expect.stringContaining('wa.me/919847012345'),
    );
    expect(screen.getByText('(you)')).toBeInTheDocument();
  });

  it('records salary once and disables the button after payment', async () => {
    const fetchSpy = mockTeamApi();
    render(<AdminTeamSection getToken={async () => 'token'} />);
    const card = await screen.findByTestId('staff-card-arun@rawescape.in');
    const button = await within(card).findByRole('button', { name: 'Record salary paid for Arun Leader' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(await screen.findByRole('status')).toHaveTextContent('₹16,000 recorded in Monthly Overheads');
    await waitFor(() => expect(within(card).getByTestId('payout-arun@rawescape.in')).toHaveTextContent('Paid ₹16,000'));
    expect(within(card).getByRole('button', { name: 'Record salary paid for Arun Leader' })).toBeDisabled();
    const posts = fetchSpy.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(JSON.parse(String(posts[0][1]?.body))).toEqual({ month: expect.stringMatching(/^\d{4}-\d{2}$/) });
  });

  it('saves permission overrides as a map, leaving role defaults out', async () => {
    const fetchSpy = mockTeamApi((url, init) =>
      init?.method === 'PATCH' && url.endsWith('/api/admin/team/u-2')
        ? jsonResponse({ ...LEADER, permissionOverrides: { can_manage_batches: true } })
        : undefined,
    );
    render(<AdminTeamSection getToken={async () => 'token'} />);
    const card = await screen.findByTestId('staff-card-arun@rawescape.in');
    fireEvent.click(within(card).getByRole('button', { name: 'Permissions' }));
    const dialog = screen.getByRole('dialog', { name: 'Permissions' });
    const group = within(dialog).getByRole('radiogroup', { name: 'Manage batches' });
    fireEvent.click(within(group).getByRole('radio', { name: 'Allow' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save permissions' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const patch = fetchSpy.mock.calls.find(([, init]) => init?.method === 'PATCH');
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({
      permissionOverrides: { can_manage_batches: true },
    });
    expect(within(card).getByText('1 override')).toBeInTheDocument();
  });

  it('validates pay amounts and password before adding staff', async () => {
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
    fireEvent.change(within(form).getByLabelText(/Temporary password/), {
      target: { value: 'LongEnough2026!' },
    });
    fireEvent.change(within(form).getByLabelText('Monthly salary (₹)'), { target: { value: '12.345' } });
    fireEvent.submit(form);
    expect(await within(form).findByRole('alert')).toHaveTextContent(/2 decimals/);
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('shows the last-super-admin refusal from the API', async () => {
    mockTeamApi((_url, init) =>
      init?.method === 'PATCH'
        ? jsonResponse({ detail: 'This is the last active super admin. Promote another super admin first.' }, 409)
        : undefined,
    );
    render(<AdminTeamSection getToken={async () => 'token'} />);
    const card = await screen.findByTestId('staff-card-owner@rawescape.in');
    fireEvent.click(within(card).getByRole('button', { name: 'Suspend' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/last active super admin/i);
  });
});

describe('<AdminBatchesSection> coordinator', () => {
  it('assigns a coordinator and shows the overlap warning', async () => {
    const batch = {
      id: 'b-1',
      tripId: 't-1',
      batchCode: 'NET-01',
      startDate: '2027-01-10',
      endDate: '2027-01-12',
      priceInr: 3000,
      originalPriceInr: null,
      totalSeats: 20,
      bookedSeats: 0,
      reservedSeats: 0,
      seatsLeft: 20,
      status: 'OPEN',
      isPublished: true,
      coordinatorAdminId: null,
      createdAt: '2026-12-01T10:00:00Z',
      updatedAt: '2026-12-01T10:00:00Z',
    } as AdminBatch;
    const trip = { id: 't-1', title: 'Netravathi Peak' } as AdminTrip;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/batches/coordinators')) {
        return jsonResponse([{ id: 'u-2', fullName: 'Arun Leader', role: 'trek_leader' }]);
      }
      if (url.endsWith('/api/admin/batches/b-1/coordinator') && init?.method === 'PUT') {
        return jsonResponse({
          batch: { ...batch, coordinatorAdminId: 'u-2' },
          warnings: ['Arun Leader already runs Kudremukh · KUD-02 (11 Jan – 13 Jan), which overlaps these dates.'],
        });
      }
      return jsonResponse({}, 404);
    });
    const onBatchesChange = vi.fn();
    render(
      <AdminBatchesSection
        batches={[batch]}
        trips={[trip]}
        canManageBatches
        getToken={async () => 'token'}
        onBatchesChange={onBatchesChange}
      />,
    );
    const select = await screen.findByLabelText('Coordinator for NET-01');
    fireEvent.change(select, { target: { value: 'u-2' } });
    expect(await screen.findByText(/overlaps these dates/)).toBeInTheDocument();
    expect(onBatchesChange).toHaveBeenCalledWith([expect.objectContaining({ coordinatorAdminId: 'u-2' })]);
    const put = fetchSpy.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ coordinatorAdminId: 'u-2' });
  });
});

describe('<AdminBatchesSection> batch expenses drawer', () => {
  it('shows Expenses when canManageBatches is false and canManageExpenses is true, and opens the drawer', async () => {
    const batch = {
      id: 'b-1',
      tripId: 't-1',
      batchCode: 'NET-01',
      startDate: '2027-01-10',
      endDate: '2027-01-12',
      priceInr: 3000,
      originalPriceInr: null,
      totalSeats: 20,
      bookedSeats: 0,
      reservedSeats: 0,
      seatsLeft: 20,
      status: 'OPEN',
      isPublished: true,
      coordinatorAdminId: null,
      createdAt: '2026-12-01T10:00:00Z',
      updatedAt: '2026-12-01T10:00:00Z',
    } as AdminBatch;
    const trip = { id: 't-1', title: 'Netravathi Peak' } as AdminTrip;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/admin/finance/batches/b-1')) {
        return jsonResponse({
          pnl: {
            batchId: 'b-1',
            tripId: 't-1',
            tripTitle: 'Netravathi Peak',
            batchCode: 'NET-01',
            startDate: '2027-01-10',
            endDate: '2027-01-12',
            status: 'OPEN',
            bookedSeats: 0,
            totalSeats: 20,
            collectedPaise: 0,
            refundedPaise: 0,
            marginPaise: 0,
            expensePaise: 0,
            expenseByCategoryPaise: {},
            netProfitPaise: 0,
          },
          entries: [],
        });
      }
      return jsonResponse({}, 404);
    });

    render(
      <AdminBatchesSection
        batches={[batch]}
        trips={[trip]}
        canManageBatches={false}
        canManageExpenses
        getToken={async () => 'token'}
        onBatchesChange={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    const expensesBtn = screen.getByRole('button', { name: 'Batch expenses for NET-01' });
    fireEvent.click(expensesBtn);

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByText('Netravathi Peak · NET-01')).toBeInTheDocument();
  });
});
