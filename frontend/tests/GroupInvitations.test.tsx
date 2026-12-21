import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GroupInvitationsPanel } from '../src/components/admin/bookings/GroupInvitationsPanel';
import * as invitationsApi from '../src/services/invitationsApi';
import type { AdminInvitation, GroupProgress } from '../src/types/admin';

vi.mock('../src/services/invitationsApi', () => ({
  createAdminInvitations: vi.fn(),
  createCoordinatorInvitations: vi.fn(),
  fetchAdminGroupProgress: vi.fn(),
  fetchCoordinatorGroupProgress: vi.fn(),
  listAdminInvitations: vi.fn(),
  listCoordinatorInvitations: vi.fn(),
  revokeAdminInvitation: vi.fn(),
  revokeCoordinatorInvitation: vi.fn(),
}));

const baseProgress: GroupProgress = {
  seats: 10,
  named: 2,
  invited: 1,
  invitationPending: 1,
  invitationCompleted: 0,
  invitationExpired: 0,
  invitationRevoked: 0,
  waiversSigned: 1,
  emergencyContacts: 1,
  idPhotos: 0,
  checkedIn: 0,
  missingDetails: 8,
  totalAmountInr: 10000,
  paidAmountInr: 4000,
  balanceDueInr: 6000,
};

const pendingInvite: AdminInvitation = {
  id: 'inv-1',
  label: 'Student 1',
  status: 'PENDING',
  createdVia: 'STAFF',
  expiresAt: '2026-12-30T00:00:00Z',
  completedAt: null,
  lastOpenedAt: null,
  opened: false,
  travelerName: null,
};

describe('GroupInvitationsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(invitationsApi.fetchAdminGroupProgress).mockResolvedValue(baseProgress);
    vi.mocked(invitationsApi.listAdminInvitations).mockResolvedValue([pendingInvite]);
  });

  it('creates links and displays them once without using web storage', async () => {
    vi.mocked(invitationsApi.createAdminInvitations).mockResolvedValue({
      items: [
        {
          id: 'inv-2',
          label: null,
          expiresAt: '2026-12-30T00:00:00Z',
          urlToken: 'secret-token-abc',
        },
        {
          id: 'inv-3',
          label: null,
          expiresAt: '2026-12-30T00:00:00Z',
          urlToken: 'secret-token-xyz',
        },
      ],
      openSlotsAfter: 5,
    });

    const getToken = vi.fn().mockResolvedValue('admin-jwt');
    render(
      <GroupInvitationsPanel
        mode="admin"
        bookingId="booking-1"
        seatCount={10}
        getToken={getToken}
      />,
    );

    expect(await screen.findByText('2/10')).toBeInTheDocument();
    expect(screen.getByText('₹6,000')).toBeInTheDocument();

    const countInput = screen.getByLabelText(/Links to create/i);
    fireEvent.change(countInput, { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: /Create links/i }));

    await waitFor(() => {
      expect(invitationsApi.createAdminInvitations).toHaveBeenCalledWith('admin-jwt', 'booking-1', {
        count: 2,
        expiresInDays: 7,
      });
    });

    const box = await screen.findByLabelText(/Generated invitation links/i);
    expect(box).toHaveValue(
      `${window.location.origin}/join#t=secret-token-abc\n${window.location.origin}/join#t=secret-token-xyz`,
    );
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it('revokes a pending invitation after inline confirm and updates status', async () => {
    const revoked: AdminInvitation = { ...pendingInvite, status: 'REVOKED' };
    vi.mocked(invitationsApi.revokeAdminInvitation).mockResolvedValue(revoked);
    vi.mocked(invitationsApi.listAdminInvitations)
      .mockResolvedValueOnce([pendingInvite])
      .mockResolvedValueOnce([revoked]);

    render(
      <GroupInvitationsPanel
        mode="admin"
        bookingId="booking-1"
        seatCount={10}
        getToken={async () => 'admin-jwt'}
      />,
    );

    expect(await screen.findByText('Student 1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm revoke' }));

    await waitFor(() => {
      expect(invitationsApi.revokeAdminInvitation).toHaveBeenCalledWith(
        'admin-jwt',
        'booking-1',
        'inv-1',
      );
    });
    expect(await screen.findByText('REVOKED')).toBeInTheDocument();
  });
});
