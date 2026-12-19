import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeskDraftsDialog } from '../src/components/admin/DeskDraftsDialog';
import { PaymentLinkControl } from '../src/components/admin/PaymentLinkControl';
import { PaymentProofControl } from '../src/components/admin/PaymentProofControl';
import type { AdminBatch, AdminBookingSummary, AdminTrip } from '../src/types/admin';
import type { DeskDraft } from '../src/types/desk';

const BOOKING: AdminBookingSummary = {
  id: 'b-1',
  publicReference: 'RE-PAY123',
  batchId: 'batch-1',
  status: 'CONFIRMED',
  seatCount: 2,
  totalAmountInr: 6000,
  upfrontAmountInr: 2000,
  balanceDueInr: 4000,
  passAccessToken: 'tok-xyz',
  leadName: 'Asha Nair',
  leadEmail: 'asha@example.com',
  leadPhone: '+919876543210',
  pickupPoint: null,
  reservedUntil: null,
  confirmedAt: null,
  createdAt: '2026-12-19T03:00:00Z',
};

describe('Task 21 frontend controls', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('PaymentLinkControl explains when Razorpay is not set up', () => {
    render(
      <PaymentLinkControl
        booking={BOOKING}
        tripTitle="Netravathi Peak"
        dateRange="12 Jan – 14 Jan"
        razorpayConfigured={false}
        getToken={async () => 'jwt'}
      />,
    );
    expect(screen.getByText(/Online payment is not set up/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Send payment link/i })).not.toBeInTheDocument();
  });

  it('PaymentLinkControl offers no link while online payments are paused', () => {
    render(
      <PaymentLinkControl
        booking={BOOKING}
        tripTitle="Netravathi Peak"
        dateRange="12 Jan – 14 Jan"
        razorpayConfigured
        paymentsPaused
        getToken={async () => 'jwt'}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Online payments are paused');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('PaymentLinkControl sends WhatsApp payment link and audits share', async () => {
    const fakeWin = { opener: {} as unknown, location: { href: '' }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(fakeWin as unknown as Window);
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, sharedAt: '2026-12-19T08:00:00Z' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    render(
      <PaymentLinkControl
        booking={BOOKING}
        tripTitle="Netravathi Peak"
        dateRange="12 Jan – 14 Jan"
        razorpayConfigured
        getToken={async () => 'jwt'}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Send payment link/i }));
    await waitFor(() => {
      expect(screen.getByText('WhatsApp opened. Send the message there.')).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/admin/bookings/b-1/payment-link-shared'),
      expect.objectContaining({ method: 'POST' }),
    );
    expect(fakeWin.opener).toBeNull();
    expect(fakeWin.location.href).toContain('https://wa.me/919876543210');
  });

  it('PaymentProofControl validates, retries on failure, and attaches proof', async () => {
    const { container } = render(
      <PaymentProofControl
        bookingId="b-1"
        paymentId="p-1"
        hasProof={false}
        getToken={async () => 'jwt'}
      />,
    );
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).toBeTruthy();

    // Reject wrong type.
    const badFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(input, { target: { files: [badFile] } });
    expect(screen.getByRole('alert')).toHaveTextContent(/JPEG, PNG, WebP image or PDF/i);

    // First attempt fails -> shows Retry.
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'Storage unavailable' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const goodFile = new File(['imgdata'], 'upi.jpg', { type: 'image/jpeg' });
    fireEvent.change(input, { target: { files: [goodFile] } });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
    });

    // Retry succeeds: presign -> PUT -> confirm proof.
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            uploadUrl: 'https://fake-s3/put',
            objectKey: 'private/payment_proof/0123456789abcdef0123456789abcdef.jpg',
            expiresInSeconds: 300,
            visibility: 'private',
            publicUrl: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(new Response('', { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ paymentId: 'p-1', hasProof: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));
    await waitFor(() => {
      expect(screen.getByText('Proof attached.')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /View proof/i })).toBeInTheDocument();
  });

  it('DeskDraftsDialog shows drafts, holds-no-seats notice, Open and Delete', () => {
    const onOpen = vi.fn();
    const onDelete = vi.fn();
    const batch = {
      id: 'batch-1',
      tripId: 'trip-1',
      batchCode: 'NP-01',
    } as AdminBatch;
    const trip = { id: 'trip-1', title: 'Netravathi Peak' } as AdminTrip;
    const draft: DeskDraft = {
      id: 'd-1',
      batchId: 'batch-1',
      label: 'Asha group',
      payload: { leadName: 'Asha', seatCount: 2 },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 7 * 86400_000).toISOString(),
    };

    render(
      <DeskDraftsDialog
        drafts={[draft]}
        batchesById={new Map([[batch.id, batch]])}
        tripsById={new Map([[trip.id, trip]])}
        loading={false}
        error={null}
        deletingId={null}
        onClose={vi.fn()}
        onRetry={vi.fn()}
        onOpenDraft={onOpen}
        onDeleteDraft={onDelete}
      />,
    );

    expect(screen.getByText(/Drafts hold no seats/i)).toBeInTheDocument();
    expect(screen.getByText('Asha group')).toBeInTheDocument();
    expect(screen.getByText(/Netravathi Peak · NP-01/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(onOpen).toHaveBeenCalledWith(draft);
    fireEvent.click(screen.getByRole('button', { name: /Delete draft Asha group/i }));
    expect(onDelete).toHaveBeenCalledWith(draft);
  });
});
