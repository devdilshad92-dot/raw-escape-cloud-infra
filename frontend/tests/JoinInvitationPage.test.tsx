import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JoinInvitationPage } from '../src/pages/JoinInvitationPage';
import { ApiError } from '../src/services/apiError';
import * as invitationsApi from '../src/services/invitationsApi';

vi.mock('../src/services/invitationsApi', () => ({
  resolveInvitation: vi.fn(),
  completeInvitation: vi.fn(),
}));

function renderPage() {
  return render(
    <HelmetProvider>
      <MemoryRouter>
        <JoinInvitationPage />
      </MemoryRouter>
    </HelmetProvider>,
  );
}

describe('JoinInvitationPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, '', '/join');
  });

  it('reads token from URL hash, strips it immediately, and completes the form', async () => {
    window.history.replaceState(null, '', '/join#t=raw-invite-token-123456');

    vi.mocked(invitationsApi.resolveInvitation).mockResolvedValue({
      tripTitle: 'Netravathi Peak',
      batchCode: 'NET-202',
      startDate: '2027-01-10',
      endDate: '2027-01-12',
      organizerFirstName: 'Anjali',
      label: 'Seat 14',
      completed: false,
      myDetails: null,
    });
    vi.mocked(invitationsApi.completeInvitation).mockResolvedValue({
      tripTitle: 'Netravathi Peak',
      batchCode: 'NET-202',
      startDate: '2027-01-10',
      endDate: '2027-01-12',
      organizerFirstName: 'Anjali',
      label: 'Seat 14',
      completed: true,
      myDetails: {
        fullName: 'Anaswara R',
        dob: null,
        gender: null,
        phone: '••••••••••2345',
        emergencyContactName: null,
        emergencyContactPhone: null,
        emergencyContactRelationship: null,
        hasMedicalNotes: false,
      },
    });

    renderPage();

    await waitFor(() => {
      expect(invitationsApi.resolveInvitation).toHaveBeenCalledWith(
        'raw-invite-token-123456',
        expect.anything(),
      );
    });
    expect(window.location.hash).toBe('');
    expect(await screen.findByText('Netravathi Peak')).toBeInTheDocument();
    expect(screen.getByText('Anjali')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Full name/i), { target: { value: 'Anaswara R' } });
    fireEvent.change(screen.getByLabelText(/Mobile number/i), { target: { value: '9845012345' } });
    fireEvent.click(screen.getByRole('button', { name: /Save my details/i }));

    await waitFor(() => {
      expect(invitationsApi.completeInvitation).toHaveBeenCalledWith(
        'raw-invite-token-123456',
        expect.objectContaining({
          fullName: 'Anaswara R',
          phone: '9845012345',
        }),
      );
    });
    expect(await screen.findByText(/You're on the list/i)).toBeInTheDocument();
  });

  it('shows the server message when the invitation link returns 410', async () => {
    window.history.replaceState(null, '', '/join#t=expired-token-999999');
    const serverMessage =
      'This invitation link has expired or was withdrawn. Ask your group coordinator for a new one.';
    vi.mocked(invitationsApi.resolveInvitation).mockRejectedValue(
      new ApiError(serverMessage, 410, 'invitation_unavailable'),
    );

    renderPage();

    expect(await screen.findByText(serverMessage)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Link unavailable/i })).toBeInTheDocument();
    expect(window.location.hash).toBe('');
  });

  it('leaves masked phone inputs empty, sends null when untouched, and shows medical notes placeholder', async () => {
    window.history.replaceState(null, '', '/join#t=edit-token-123456');

    vi.mocked(invitationsApi.resolveInvitation).mockResolvedValue({
      tripTitle: 'Netravathi Peak',
      batchCode: 'NET-202',
      startDate: '2027-01-10',
      endDate: '2027-01-12',
      organizerFirstName: 'Anjali',
      label: 'Seat 14',
      completed: true,
      myDetails: {
        fullName: 'Anaswara R',
        dob: '1999-04-12',
        gender: 'Female',
        phone: '•••••••••2345',
        emergencyContactName: 'Amma',
        emergencyContactPhone: '•••••••••8765',
        emergencyContactRelationship: 'Mother',
        hasMedicalNotes: true,
      },
    });
    vi.mocked(invitationsApi.completeInvitation).mockResolvedValue({
      tripTitle: 'Netravathi Peak',
      batchCode: 'NET-202',
      startDate: '2027-01-10',
      endDate: '2027-01-12',
      organizerFirstName: 'Anjali',
      label: 'Seat 14',
      completed: true,
      myDetails: {
        fullName: 'Anaswara R Updated',
        dob: '1999-04-12',
        gender: 'Female',
        phone: '•••••••••2345',
        emergencyContactName: 'Amma',
        emergencyContactPhone: '•••••••••8765',
        emergencyContactRelationship: 'Mother',
        hasMedicalNotes: true,
      },
    });

    renderPage();

    const phoneInput = await screen.findByLabelText(/Mobile number/i);
    const emergencyPhoneInput = screen.getByLabelText(/Emergency phone/i);
    const medicalInput = screen.getByLabelText(/Medical notes or allergies/i);

    expect(phoneInput).toHaveValue('');
    expect(phoneInput).toHaveAttribute('placeholder', 'Saved: •••••••••2345');
    expect(emergencyPhoneInput).toHaveValue('');
    expect(emergencyPhoneInput).toHaveAttribute('placeholder', 'Saved: •••••••••8765');
    expect(medicalInput).toHaveValue('');
    expect(medicalInput).toHaveAttribute('placeholder', 'Notes on file — type to replace');

    fireEvent.change(screen.getByLabelText(/Full name/i), {
      target: { value: 'Anaswara R Updated' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save my details/i }));

    await waitFor(() => {
      expect(invitationsApi.completeInvitation).toHaveBeenCalledWith(
        'edit-token-123456',
        expect.objectContaining({
          fullName: 'Anaswara R Updated',
          phone: null,
          emergencyContactPhone: null,
          medicalNotes: null,
        }),
      );
    });
    expect(await screen.findByText(/You're on the list/i)).toBeInTheDocument();
  });
});
